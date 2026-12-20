// Настройки сворачивания активности агента (размышления и инструменты)
// между текстовыми ответами в ленте чата.

import { ref } from "vue";

export type ActivitySummaryStyle = "summary" | "cli" | "minimal";
export type ActivityCollapseMode = "except-tail" | "completed-turn" | "always";

const SUMMARY_STORAGE_KEY = "onto.activity-summary";
const COLLAPSE_STORAGE_KEY = "onto.activity-collapse";

const SUMMARY_STYLES: readonly ActivitySummaryStyle[] = ["summary", "cli", "minimal"];
const COLLAPSE_MODES: readonly ActivityCollapseMode[] = ["except-tail", "completed-turn", "always"];

function loadChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return allowed.includes(stored as T) ? (stored as T) : fallback;
  } catch {
    return fallback;
  }
}

function persistChoice(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Переполнение хранилища не критично: настройка проживет до перезапуска.
  }
}

/** Вид свернутой группы активности; по умолчанию - сводка как у ToolGroupCard. */
export const activitySummaryStyle = ref<ActivitySummaryStyle>(
  loadChoice(SUMMARY_STORAGE_KEY, SUMMARY_STYLES, "summary"),
);

/** Когда группа сворачивается: везде кроме хвоста, только в завершенных
 *  ходах или сразу вся, включая текущий ход. */
export const activityCollapseMode = ref<ActivityCollapseMode>(
  loadChoice(COLLAPSE_STORAGE_KEY, COLLAPSE_MODES, "except-tail"),
);

export function setActivitySummaryStyle(style: ActivitySummaryStyle): void {
  activitySummaryStyle.value = style;
  persistChoice(SUMMARY_STORAGE_KEY, style);
}

export function setActivityCollapseMode(mode: ActivityCollapseMode): void {
  activityCollapseMode.value = mode;
  persistChoice(COLLAPSE_STORAGE_KEY, mode);
}
