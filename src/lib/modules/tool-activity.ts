// Подпись фазы running: что делает выполняемый инструмент, в настоящем времени.

import type { DisplayMessage } from "../types";

/** Что выполняется в группе прямо сейчас: незавершенный вызов или размышление. */
export type RunningStep =
  | { kind: "tool"; toolName: string; startedAtMs?: number }
  | { kind: "thinking"; startedAtMs?: number };

/**
 * Текущий шаг живой группы: последний вызов без своего результата, а если
 * такого нет - еще стримящееся размышление модели. startedAtMs - когда шаг
 * начался, чтобы шапка могла показывать его живое время.
 */
export function runningStep(items: DisplayMessage[]): RunningStep | null {
  const resolved = new Set<string>();
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (!item) continue;
    if (item.kind === "tool_result") {
      if (item.toolUseId) resolved.add(item.toolUseId);
      continue;
    }
    if (item.kind === "tool_use") {
      if (item.toolUseId && resolved.has(item.toolUseId)) continue;
      return { kind: "tool", toolName: item.toolName ?? item.text, startedAtMs: item.timestampMs };
    }
  }
  const last = items[items.length - 1];
  if (last?.kind === "thinking" && last.streaming) {
    return { kind: "thinking", startedAtMs: last.timestampMs };
  }
  return null;
}

const TOOL_ACTIVITY_VERBS: Record<string, string> = {
  Bash: "Выполняю команду",
  Read: "Читаю файл",
  Edit: "Правлю файл",
  MultiEdit: "Правлю файл",
  Write: "Пишу файл",
  NotebookEdit: "Правлю блокнот",
  Glob: "Ищу файлы",
  Grep: "Ищу по файлам",
  WebFetch: "Читаю страницу",
  WebSearch: "Ищу в сети",
  Task: "Запускаю подагента",
  Agent: "Запускаю подагента",
  TaskCreate: "Планирую задачи",
  TaskUpdate: "Обновляю задачи",
  TaskOutput: "Жду фоновую задачу",
  TodoWrite: "Обновляю план",
};

/** Глагол инструмента; незнакомый инструмент называется по имени. */
export function toolActivityVerb(toolName: string): string {
  return TOOL_ACTIVITY_VERBS[toolName] ?? `Выполняю ${toolName}`;
}
