// Что сейчас происходит в ходе для статус-бара в духе Claude Code CLI:
// фаза, подпись и время с начала хода. Подпись - тема задачи в работе,
// а без задач - глагол фазы, который меняется по ходу времени.

import type { SessionTab } from "../types";
import { formatElapsedSeconds } from "./timestamps";
import { toolActivityVerb } from "./tool-activity";

export type TurnPhase = "thinking" | "writing" | "running" | "waiting";

export interface TurnActivity {
  phase: TurnPhase;
  /** Русская подпись фазы для меты статус-бара. */
  phaseLabel: string;
  label: string;
  elapsedSeconds: number;
  /** Время в русских единицах, как в ленте: "4с", "1м 5с". */
  elapsedLabel: string;
}

/** Подписи фаз: сырой enum в статус-бар не показываем. */
export const TURN_PHASE_LABELS: Record<TurnPhase, string> = {
  thinking: "размышляет",
  writing: "пишет ответ",
  running: "работает",
  waiting: "ожидание",
};

export const SPINNER_FRAMES = ["·", "✢", "✳", "✶", "✻", "✽"];

const VERB_ROTATE_SECONDS = 4;
const PHASE_VERBS: Record<Exclude<TurnPhase, "running">, string[]> = {
  thinking: ["Думаю", "Размышляю", "Обдумываю", "Прикидываю", "Взвешиваю"],
  writing: ["Пишу ответ", "Формулирую", "Набрасываю текст", "Собираю ответ"],
  waiting: ["Жду вашего решения"],
};

/** Статус хода или null, когда ход не идет. */
export function resolveTurnActivity(tab: SessionTab, nowMs: number): TurnActivity | null {
  if (!tab.busy || !tab.running) return null;
  const startedAt = tab.turnStartedAt ?? nowMs;
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const activeTool = unresolvedToolName(tab);
  const phase = resolvePhase(tab, activeTool);
  const label = resolveLabel(tab, phase, activeTool, elapsedSeconds);
  return {
    phase,
    phaseLabel: TURN_PHASE_LABELS[phase],
    label,
    elapsedSeconds,
    elapsedLabel: formatElapsed(elapsedSeconds),
  };
}

function resolvePhase(tab: SessionTab, activeTool: string | null): TurnPhase {
  if (tab.pendingPermission) return "waiting";
  if (tab.streamingThinking) return "thinking";
  if (activeTool) return "running";
  if (tab.streamingText) return "writing";
  return "thinking";
}

function resolveLabel(
  tab: SessionTab,
  phase: TurnPhase,
  activeTool: string | null,
  elapsedSeconds: number,
): string {
  if (phase === "waiting") return "Жду вашего решения";
  const task = tab.tasks.find((item) => item.status === "in_progress");
  if (task?.subject.trim()) return task.subject.trim();
  if (phase === "running") {
    return activeTool ? toolActivityVerb(activeTool) : "Работаю";
  }
  const verbs = PHASE_VERBS[phase];
  return verbs[Math.floor(elapsedSeconds / VERB_ROTATE_SECONDS) % verbs.length] ?? "Работаю";
}

/** Последний вызов инструмента, результат которого еще не пришел. */
function unresolvedToolName(tab: SessionTab): string | null {
  const resolved = new Set<string>();
  for (let index = tab.messages.length - 1; index >= 0; index--) {
    const message = tab.messages[index];
    if (!message) continue;
    if (message.kind === "tool_result") {
      if (message.toolUseId) resolved.add(message.toolUseId);
      continue;
    }
    if (message.kind !== "tool_use" || message.input === undefined) continue;
    if (message.toolUseId && resolved.has(message.toolUseId)) continue;
    return message.toolName ?? message.text;
  }
  return null;
}

/** Время хода в тех же русских единицах, что и длительности в ленте. */
export function formatElapsed(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return formatElapsedSeconds(safe * 1000);
}
