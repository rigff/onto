// Сводка активности агента для свернутой группы в ленте: состав вызовов,
// размышления, ошибки и суммарное время.

import type { DisplayMessage } from "../types";

export interface ToolCount {
  name: string;
  count: number;
  tone: string;
}

export interface ActivitySummary {
  toolCounts: ToolCount[];
  actionCount: number;
  errorCount: number;
  thinkingCount: number;
  thinkingMs: number;
  thinkingTokens: number;
  totalDurationMs: number;
}

/** Цвет инструмента по семейству: как подсветка в терминале. */
export function toolToneClass(name: string): string {
  if (name === "Bash") return "tone-green";
  if (name === "Edit" || name === "Write" || name === "NotebookEdit") return "tone-orange";
  return "";
}

export function summarizeActivity(items: DisplayMessage[]): ActivitySummary {
  const counts = new Map<string, number>();
  let actionCount = 0;
  let errorCount = 0;
  let thinkingCount = 0;
  let thinkingMs = 0;
  let thinkingTokens = 0;
  let totalDurationMs = 0;
  for (const item of items) {
    if (item.kind === "tool_use") {
      const name = item.toolName ?? "tool";
      counts.set(name, (counts.get(name) ?? 0) + 1);
      actionCount += 1;
      totalDurationMs += item.durationMs ?? 0;
    } else if (item.kind === "thinking") {
      thinkingCount += 1;
      thinkingMs += item.durationMs ?? 0;
      thinkingTokens += item.thinkingTokens ?? 0;
      totalDurationMs += item.durationMs ?? 0;
    } else if (item.kind === "tool_result" && item.isError) {
      errorCount += 1;
    }
  }
  return {
    toolCounts: [...counts.entries()].map(([name, count]) => ({
      name,
      count,
      tone: toolToneClass(name),
    })),
    actionCount,
    errorCount,
    thinkingCount,
    thinkingMs,
    thinkingTokens,
    totalDurationMs,
  };
}

export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function actionsLabel(count: number): string {
  return `${count} ${plural(count, "действие", "действия", "действий")}`;
}

export function stepsLabel(count: number): string {
  return `${count} ${plural(count, "шаг", "шага", "шагов")}`;
}

export function errorsLabel(count: number): string {
  return `${count} ${plural(count, "ошибка", "ошибки", "ошибок")}`;
}

export function elementsLabel(count: number): string {
  return `${count} ${plural(count, "элемент", "элемента", "элементов")}`;
}

export function thinkingsLabel(count: number): string {
  return `${count} ${plural(count, "размышление", "размышления", "размышлений")}`;
}
