// Ночная смена (B10): инструкция автопилоту из очереди задач и подписи.
// Сама очередь хранится в файле .onto-night.md папки проекта (Rust night.rs).

import type { NightTask } from "../api/night";
import { plural } from "./activity-summary";

/** Имя файла очереди в папке проекта: совпадает с константой бэкенда. */
export const NIGHT_QUEUE_FILE_NAME = ".onto-night.md";

/** Открытые задачи очереди в порядке файла. */
export function pendingNightTasks(tasks: NightTask[]): NightTask[] {
  return tasks.filter((task) => !task.done);
}

/** Текст инструкции автопилоту; пусто, если открытых задач нет. */
export function buildNightInstruction(tasks: NightTask[], queuePath: string): string {
  const pending = pendingNightTasks(tasks);
  if (pending.length === 0) return "";
  return [
    "Ночная смена: выполняй открытые задачи очереди по порядку, по одной за раз.",
    `Очередь лежит в файле ${queuePath}: отмечай выполненную задачу как - [x].`,
    "После каждой задачи прогоняй проверки и коммить результат. Если задача уже сделана или невыполнима, коротко напиши почему в итоге и переходи к следующей.",
    "",
    `Очередь задач (${pending.length}):`,
    ...pending.map((task, index) => `${index + 1}. ${task.text}`),
  ].join("\n");
}

/** «3 задачи, 1 выполнена» для строки под редактором очереди. */
export function nightQueueSummary(tasks: NightTask[]): string {
  if (tasks.length === 0) return "очередь пуста";
  const pending = pendingNightTasks(tasks).length;
  const done = tasks.length - pending;
  const openLabel = `${pending} ${plural(pending, "задача", "задачи", "задач")}`;
  if (done === 0) return openLabel;
  return `${openLabel}, ${done} ${plural(done, "выполнена", "выполнены", "выполнено")}`;
}
