// Статус вкладки для точки в верхней панели: прогресс, ожидание ответа
// пользователя, завершенный ход или ошибка.

import type { SessionTab } from "../types";

export type TabStatus = "idle" | "working" | "question" | "done" | "error";

/** Что сейчас происходит в сессии; вопрос важнее фоновой работы. */
export function tabStatus(tab: SessionTab): TabStatus {
  if (tab.pendingPermission) return "question";
  if (tab.busy && tab.running) return "working";
  if (tab.outcome === "error") return "error";
  if (tab.outcome === "done") return "done";
  return "idle";
}

export const TAB_STATUS_LABELS: Record<TabStatus, string> = {
  idle: "ожидает",
  working: "идет ответ",
  question: "ждет ответа",
  done: "ход завершен",
  error: "ошибка",
};
