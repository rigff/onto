// Ревью изменений хода или автопилот-смены (B2): область по снимкам, промпт
// для read-only проверки diff моделью и подписи сводки.

import { listCheckpoints, type ChangesSummary } from "../api/checkpoints";
import type { AutonomyState, DisplayMessage, SessionTab } from "../types";
import { plural } from "./activity-summary";
import { formatClock } from "./timestamps";
import { formatCheckpointTime } from "./checkpoint-format";

/** Область ревью: от какого снимка и до какого (нет - до текущего состояния). */
export interface ChangeReviewScope {
  tabId: string;
  fromId: string;
  toId?: string;
  /** Заголовок диалога: «Что изменилось за ход» или «за смену». */
  title: string;
  /** Подзаголовок: что именно сравнивается. */
  subtitle: string;
}

const MAX_REVIEW_DIFF_CHARS = 24_000;
const MAX_FILES_IN_PROMPT = 24;

/** Область ревью для пользовательского сообщения с точкой отката. */
export function turnReviewScope(tabId: string, message: DisplayMessage): ChangeReviewScope | null {
  if (!message.checkpointId) return null;
  const time = message.timestampMs ? formatClock(message.timestampMs) : "";
  return {
    tabId,
    fromId: message.checkpointId,
    toId: message.checkpointPostId,
    title: "Что изменилось за ход",
    subtitle: message.checkpointPostId
      ? `Изменения файлов за этот ход${time ? ` (сообщение в ${time})` : ""}`
      : `Снимок до хода${time ? ` (${time})` : ""} сравнивается с текущим состоянием папки`,
  };
}

/**
 * Область ревью смены автопилота: от первого снимка после старта смены до
 * текущего состояния папки. Снимков до старта именно этой смены нет - нет
 * и ревью: старый снимок сессии показал бы чужие изменения.
 */
export async function shiftReviewScope(
  tab: SessionTab,
  state: AutonomyState,
): Promise<ChangeReviewScope | null> {
  const items = await listCheckpoints(tab.cwd, tab.id);
  const pre = items
    .filter((item) => item.kind === "pre")
    .sort((left, right) => left.createdAtMs - right.createdAtMs);
  const from = pre.find((item) => item.createdAtMs >= state.startedAt - 2000);
  if (!from) return null;
  return {
    tabId: tab.id,
    fromId: from.id,
    title: "Что изменилось за смену",
    subtitle: `Снимок до начала смены (${formatCheckpointTime(from.createdAtMs)}) и текущее состояние папки`,
  };
}

export function changedFileKindLabel(kind: string): string {
  if (kind === "added") return "создан";
  if (kind === "deleted") return "удален";
  return "изменен";
}

/** Строка сводки: «3 файла · +42 -17». */
export function describeChanges(summary: ChangesSummary): string {
  const count = summary.files.length;
  const files = `${count} ${plural(count, "файл", "файла", "файлов")}`;
  return `${files} · +${summary.added} -${summary.removed}`;
}

/** Промпт для модели: read-only ревью diff с коротким списком находок. */
export function buildReviewPrompt(scopeTitle: string, summary: ChangesSummary): string {
  const fileLines = summary.files
    .slice(0, MAX_FILES_IN_PROMPT)
    .map(
      (file) =>
        `- ${changedFileKindLabel(file.kind)}: ${file.path} (+${file.added} -${file.removed})`,
    )
    .join("\n");
  const chunks: string[] = [];
  let budget = MAX_REVIEW_DIFF_CHARS;
  for (const file of summary.files) {
    if (budget <= 0) break;
    const chunk = file.diff.slice(0, budget);
    chunks.push(chunk);
    budget -= chunk.length;
  }
  const sections = [
    "Сделай короткое read-only ревью изменений кода на русском языке.",
    "Не запускай инструменты и не правь файлы: смотри только на diff из этого сообщения.",
    "Не пиши разметку вызовов инструментов (DSML, XML, tool calls) - ответь обычным текстом.",
    "Перечисли до 5 существенных находок: ошибки, риски, забытые случаи. Каждый пункт начинай с пути файла и коротко объясняй, что не так. Если замечаний нет, ответь одной строкой: Замечаний нет.",
    `Область ревью: ${scopeTitle}`,
    `Файлы (${summary.files.length}, всего +${summary.added} -${summary.removed}):\n${fileLines}`,
  ];
  if (chunks.length > 0) sections.push("Diff:\n" + chunks.join("\n"));
  return sections.join("\n\n");
}
