// Состояние списка задач сессии из вызовов TaskCreate/TaskUpdate.
// Работает одинаково для истории и живого стрима.

import type { SessionTab, TaskItem } from "../types";

/** TaskCreate и его результат приходят разными событиями: связываем по tool_use_id.
 *  Карта живет на вкладке: при закрытии вкладки незавершенные пары собирает GC. */
const pendingCreates = new WeakMap<SessionTab, Map<string, string>>();

function pendingCreatesFor(tab: SessionTab): Map<string, string> {
  let map = pendingCreates.get(tab);
  if (!map) {
    map = new Map();
    pendingCreates.set(tab, map);
  }
  return map;
}

const KNOWN_STATUSES = ["pending", "in_progress", "completed"] as const;

export function applyTaskToolUse(
  tab: SessionTab,
  toolUseId: string | null | undefined,
  name: string,
  input: unknown,
): void {
  const fields = asRecord(input);
  if (!fields) return;
  if (name === "TaskCreate" && toolUseId) {
    pendingCreatesFor(tab).set(toolUseId, typeof fields.subject === "string" ? fields.subject : "Задача");
    return;
  }
  if (name === "TaskUpdate") {
    const taskId = String(fields.taskId ?? "");
    const index = tab.tasks.findIndex((task) => task.id === taskId);
    const status = fields.status;
    if (index < 0 || typeof status !== "string") return;
    if (status === "deleted") {
      tab.tasks.splice(index, 1);
      return;
    }
    const task = tab.tasks[index];
    if (task && isKnownStatus(status)) {
      task.status = status;
    }
    if (task && typeof fields.subject === "string" && fields.subject) {
      task.subject = fields.subject;
    }
  }
}

/** Результат TaskCreate содержит номер: "Task #3 created successfully: ...". */
export function applyTaskToolResult(
  tab: SessionTab,
  toolUseId: string | null | undefined,
  text: string,
): void {
  if (!toolUseId) return;
  const map = pendingCreates.get(tab);
  const subject = map?.get(toolUseId);
  if (subject === undefined || !map) return;
  map.delete(toolUseId);
  const found = /Task #(\d+) created/.exec(text);
  const id = found?.[1] ?? String(tab.tasks.length + 1);
  if (tab.tasks.some((task) => task.id === id)) return;
  tab.tasks.push({ id, subject, status: "pending" });
  tab.tasks.sort((left, right) => Number(left.id) - Number(right.id));
}

export function countTasks(tasks: TaskItem[]): {
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
} {
  return {
    total: tasks.length,
    completed: tasks.filter((task) => task.status === "completed").length,
    inProgress: tasks.filter((task) => task.status === "in_progress").length,
    pending: tasks.filter((task) => task.status === "pending").length,
  };
}

function isKnownStatus(status: string): status is TaskItem["status"] {
  return (KNOWN_STATUSES as readonly string[]).includes(status);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}
