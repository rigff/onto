// Ретро смены автопилота (B13): локальный отчет о том, что было за смену.
// Считается по переписке сессии и состоянию автопилота на этой машине и
// никуда не отправляется.

import type { AutonomyState, DisplayMessage, SessionTab } from "../types";
import { autonomyStatusText, formatUsd } from "./autonomy";

export interface RetroToolUsage {
  toolName: string;
  count: number;
  errors: number;
}

/** Повтор: один и тот же инструмент с тем же вводом больше одного раза. */
export interface RetroRepeat {
  toolName: string;
  count: number;
  brief: string;
}

/** Отчет по смене: длительность, расход, ошибки, инструменты и повторы. */
export interface ShiftRetro {
  /** Автопилот у сессии запускался: без него отчет пуст. */
  hasShift: boolean;
  statusLabel: string;
  durationMs: number;
  costUsd: number;
  budgetUsd: number;
  humanMessages: number;
  continues: number;
  compactions: number;
  toolCalls: number;
  toolUsage: RetroToolUsage[];
  repeats: RetroRepeat[];
  apiErrors: number;
  toolErrors: number;
  verifyRuns: number;
  verifyFailed: number;
  lastResult: string;
}

const MAX_TOOL_ENTRIES = 6;
const MAX_REPEAT_ENTRIES = 5;
const MAX_BRIEF_CHARS = 70;
const MAX_LAST_RESULT_CHARS = 400;

function clampText(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit - 1)}…` : trimmed;
}

/** Короткое описание ввода инструмента для строки повтора. */
function describeInput(input: unknown): string {
  if (input === null || input === undefined) return "";
  if (typeof input !== "object") return clampText(String(input), MAX_BRIEF_CHARS);
  const source = input as Record<string, unknown>;
  for (const key of ["command", "file_path", "path", "pattern", "description", "query", "url", "prompt"]) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return clampText(value, MAX_BRIEF_CHARS);
  }
  try {
    return clampText(JSON.stringify(input), MAX_BRIEF_CHARS);
  } catch {
    return "";
  }
}

function inputKey(input: unknown): string | null {
  try {
    return JSON.stringify(input) ?? null;
  } catch {
    return null;
  }
}

interface MessageStats {
  humanMessages: number;
  continues: number;
  compactions: number;
  apiErrors: number;
  toolErrors: number;
  toolCalls: number;
  verifyRuns: number;
  verifyFailed: number;
  messageCostUsd: number;
  lastResult: string;
  toolUsage: RetroToolUsage[];
  repeats: RetroRepeat[];
}

/** Проход по ленте: считает все, что не зависит от состояния автопилота.
 *  sinceMs - начало смены: сообщения до него к смене не относятся. */
function collectMessageStats(messages: DisplayMessage[], sinceMs?: number): MessageStats {
  const toolUsage = new Map<string, RetroToolUsage>();
  const toolNameByUseId = new Map<string, string>();
  const repeats = new Map<string, RetroRepeat>();
  const stats: MessageStats = {
    humanMessages: 0,
    continues: 0,
    compactions: 0,
    apiErrors: 0,
    toolErrors: 0,
    toolCalls: 0,
    verifyRuns: 0,
    verifyFailed: 0,
    messageCostUsd: 0,
    lastResult: "",
    toolUsage: [],
    repeats: [],
  };
  for (const message of messages) {
    if (
      sinceMs !== undefined &&
      typeof message.timestampMs === "number" &&
      message.timestampMs < sinceMs
    ) {
      continue;
    }
    if (message.costUsd !== undefined && Number.isFinite(message.costUsd)) {
      stats.messageCostUsd += Math.max(0, message.costUsd);
    }
    switch (message.kind) {
      case "user":
        stats.humanMessages += 1;
        break;
      case "autonomy_continue":
        stats.continues += 1;
        break;
      case "compact_summary":
        stats.compactions += 1;
        break;
      case "verify":
        if (message.verify) {
          stats.verifyRuns += 1;
          if (!message.verify.ok) stats.verifyFailed += 1;
        }
        break;
      case "assistant":
        if (message.isError) {
          stats.apiErrors += 1;
        } else if (message.text.trim()) {
          stats.lastResult = message.text;
        }
        break;
      case "tool_use": {
        stats.toolCalls += 1;
        const toolName = message.toolName ?? message.text;
        if (message.toolUseId) toolNameByUseId.set(message.toolUseId, toolName);
        const usage = toolUsage.get(toolName) ?? { toolName, count: 0, errors: 0 };
        usage.count += 1;
        toolUsage.set(toolName, usage);
        const serialized = message.input === undefined ? null : inputKey(message.input);
        if (serialized !== null) {
          const key = `${toolName}\u0000${serialized}`;
          const repeat = repeats.get(key) ?? {
            toolName,
            count: 0,
            brief: describeInput(message.input),
          };
          repeat.count += 1;
          repeats.set(key, repeat);
        }
        break;
      }
      case "tool_result":
        if (message.isError) {
          stats.toolErrors += 1;
          const toolName = message.toolUseId ? toolNameByUseId.get(message.toolUseId) : undefined;
          const usage = toolName ? toolUsage.get(toolName) : undefined;
          if (usage) usage.errors += 1;
        }
        break;
      default:
        break;
    }
  }
  stats.toolUsage = [...toolUsage.values()]
    .sort((left, right) => right.count - left.count || left.toolName.localeCompare(right.toolName))
    .slice(0, MAX_TOOL_ENTRIES);
  stats.repeats = [...repeats.values()]
    .filter((repeat) => repeat.count > 1)
    .sort((left, right) => right.count - left.count || left.toolName.localeCompare(right.toolName))
    .slice(0, MAX_REPEAT_ENTRIES);
  stats.lastResult = clampText(stats.lastResult, MAX_LAST_RESULT_CHARS);
  return stats;
}

/** Стоимость смены: расход бэкенда (spentUsd), а у старых состояний без
 *  него - сумма costUsd ответов в ленте. */
function shiftCost(state: AutonomyState | undefined, messageCostUsd: number): number {
  if (state === undefined) return 0;
  const spent = state.spentUsd;
  if (typeof spent === "number" && Number.isFinite(spent) && spent > 0) return spent;
  return messageCostUsd;
}

/** Длительность смены: идущая считается до «сейчас», вставшая - до паузы. */
function shiftDuration(state: AutonomyState | undefined, now: number): number {
  if (!state) return 0;
  const endedAt = state.status === "active" ? now : Math.max(state.updatedAt, state.startedAt);
  return Math.max(0, endedAt - state.startedAt);
}

/** Собирает ретро смены по вкладке и ее состоянию автопилота. */
export function buildShiftRetro(
  tab: SessionTab,
  state: AutonomyState | undefined,
  now: number = Date.now(),
): ShiftRetro {
  const stats = collectMessageStats(tab.messages, state?.startedAt);
  const hasShift = state !== undefined;
  return {
    hasShift,
    statusLabel: state ? autonomyStatusText(state) : "Автопилот не запускался",
    durationMs: shiftDuration(state, now),
    costUsd: shiftCost(state, stats.messageCostUsd),
    budgetUsd: state?.budgetUsd ?? 0,
    humanMessages: stats.humanMessages,
    continues: state ? state.turns : stats.continues,
    compactions: state ? state.compactions : stats.compactions,
    toolCalls: stats.toolCalls,
    toolUsage: stats.toolUsage,
    repeats: stats.repeats,
    apiErrors: stats.apiErrors,
    toolErrors: stats.toolErrors,
    verifyRuns: stats.verifyRuns,
    verifyFailed: stats.verifyFailed,
    lastResult: stats.lastResult,
  };
}

/** Длительность смены словами: «2 ч 15 мин», «42 мин», «меньше минуты». */
export function formatRetroDuration(ms: number): string {
  if (ms <= 0) return "0 мин";
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 1) return "меньше минуты";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours} ч ${minutes} мин`;
  if (hours > 0) return `${hours} ч`;
  return `${minutes} мин`;
}

/** Текст ретро для копирования: краткий отчет одной заметкой. */
export function formatRetroText(retro: ShiftRetro, title: string): string {
  const lines = [`Ретро смены «${title}»`];
  if (!retro.hasShift) {
    lines.push("Автопилот в этой сессии не запускался.");
    return lines.join("\n");
  }
  lines.push(`Статус: ${retro.statusLabel}`);
  lines.push(`Длительность: ${formatRetroDuration(retro.durationMs)}`);
  lines.push(
    retro.budgetUsd > 0
      ? `Расход: ${formatUsd(retro.costUsd)} из ${formatUsd(retro.budgetUsd)}`
      : `Расход: ${formatUsd(retro.costUsd)}`,
  );
  lines.push(
    `Запросов человека: ${retro.humanMessages}, продолжений автопилота: ${retro.continues}, сжатий контекста: ${retro.compactions}`,
  );
  lines.push(
    `Проверки после хода: прогонов ${retro.verifyRuns}, с ошибками ${retro.verifyFailed}`,
  );
  lines.push(`Ошибки: API ${retro.apiErrors}, инструментов ${retro.toolErrors}`);
  if (retro.toolUsage.length > 0) {
    const usage = retro.toolUsage
      .map((item) => `${item.toolName} ${item.count}${item.errors > 0 ? ` (ошибок ${item.errors})` : ""}`)
      .join(", ");
    lines.push(`Инструменты: ${usage}`);
  }
  if (retro.repeats.length > 0) {
    lines.push("Повторы:");
    for (const repeat of retro.repeats) {
      lines.push(`- ${repeat.toolName} x${repeat.count}: ${repeat.brief || "без параметров"}`);
    }
  }
  if (retro.lastResult) {
    lines.push("Последний итог:");
    lines.push(retro.lastResult);
  }
  return lines.join("\n");
}
