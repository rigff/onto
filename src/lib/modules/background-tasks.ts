// Фоновые процессы сессии: Bash с run_in_background, его лог и остановка.
// Источники: текст tool_result ("Command running in background with ID: ..."),
// system-события task_started/task_notification/background_tasks_changed и
// user-сообщения <task-notification> из транскрипта.

import type { BackgroundTask, BackgroundTaskStatus, DisplayMessage, SessionTab } from "../types";
import type { TaskNotification } from "./notifications";

const BACKGROUND_ID_MARKER = "Command running in background with ID:";
const OUTPUT_FILE_MARKER = "Output is being written to:";
const DESCRIPTION_MAX_CHARS = 120;
const FINISHED_TASKS_LIMIT = 20;

const STATUS_BY_NAME: Record<string, BackgroundTaskStatus> = {
  running: "running",
  completed: "completed",
  failed: "failed",
  stopped: "stopped",
  killed: "stopped",
  cancelled: "stopped",
};

/**
 * Достает id задачи и путь лога из текста результата фоновой Bash-команды.
 * Маркер обязан стоять в начале результата: иначе цитата из лога или кода
 * (например, в выводе поиска по файлам) заводила бы фантомную задачу.
 */
export function parseBackgroundResult(text: string): { id: string; outputFile?: string } | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith(BACKGROUND_ID_MARKER)) return null;
  const idMatch = /^[\s]*([^\s.]+)/.exec(trimmed.slice(BACKGROUND_ID_MARKER.length));
  const id = idMatch?.[1];
  if (!id) return null;
  return { id, outputFile: parseOutputFile(trimmed) };
}

function parseOutputFile(text: string): string | undefined {
  const markerIndex = text.indexOf(OUTPUT_FILE_MARKER);
  if (markerIndex < 0) return undefined;
  let rest = text.slice(markerIndex + OUTPUT_FILE_MARKER.length).trim();
  const lineEnd = rest.indexOf("\n");
  if (lineEnd >= 0) rest = rest.slice(0, lineEnd);
  const noticeIndex = rest.indexOf("You will be notified");
  if (noticeIndex >= 0) rest = rest.slice(0, noticeIndex).trim();
  rest = rest.replace(/[\s.]+$/, "");
  return rest.length > 0 ? rest : undefined;
}

/** Результат фоновой Bash-команды пришел в поток: заводим или дополняем задачу. */
export function registerBackgroundResult(
  tab: SessionTab,
  toolUseId: string | undefined,
  resultText: string,
): void {
  const parsed = parseBackgroundResult(resultText);
  if (!parsed) return;
  const info = describeToolUse(tab, toolUseId);
  upsertTask(tab, {
    id: parsed.id,
    toolUseId,
    description: info.description,
    command: info.command,
    outputFile: parsed.outputFile,
    startedAt: info.startedAt,
  });
}

/** User-сообщение <task-notification>: обновляем статус уже известной задачи. */
export function applyNotificationMessage(
  tab: SessionTab,
  notification: TaskNotification,
  finishedAt?: number,
): void {
  const task = tab.backgroundTasks.find((item) => item.id === notification.id);
  if (!task) return;
  if (notification.status) task.status = STATUS_BY_NAME[notification.status] ?? task.status;
  if (notification.summary) task.summary = notification.summary;
  if (notification.outputFile) task.outputFile = notification.outputFile;
  if (task.status !== "running") task.finishedAt = finishedAt ?? Date.now();
}

interface SystemTaskEvent {
  subtype?: string;
  task_id?: string;
  tool_use_id?: string;
  description?: string;
  task_type?: string;
  ambient?: boolean;
  status?: string;
  summary?: string;
  output_file?: string;
  tasks?: unknown;
}

/** System-события фоновых задач из stream-json; true, если подтип наш. */
export function applySystemTaskEvent(tab: SessionTab, data: unknown): boolean {
  const event = data as SystemTaskEvent | null;
  if (!event?.subtype) return false;
  if (event.subtype === "task_started") {
    applyTaskStarted(tab, event);
    return true;
  }
  if (event.subtype === "task_notification") {
    applySystemTaskNotification(tab, event);
    return true;
  }
  if (event.subtype === "background_tasks_changed") {
    applyTasksChanged(tab, event.tasks);
    return true;
  }
  return false;
}

function applyTaskStarted(tab: SessionTab, event: SystemTaskEvent): void {
  if (event.ambient || !event.task_id) return;
  // Панель про фоновые процессы: субагенты и внутренние задачи не здесь.
  if (event.task_type && event.task_type !== "local_bash") return;
  // Каждый долгий Bash запоминаем как задачу хода: кнопка стоп шлет по
  // этим id stop_task, чтобы убить и обычную команду переднего плана.
  rememberToolTaskId(tab, event.task_id);
  // В панель попадают только запущенные с run_in_background: у них есть
  // файл лога и отдельная кнопка «Выключить».
  if (!isBackgroundBash(tab, event.tool_use_id)) return;
  const info = describeToolUse(tab, event.tool_use_id);
  upsertTask(tab, {
    id: event.task_id,
    toolUseId: event.tool_use_id,
    description: clipDescription(event.description) ?? info.description,
    command: info.command,
    startedAt: info.startedAt,
  });
}

function rememberToolTaskId(tab: SessionTab, taskId: string): void {
  const ids = (tab.toolTaskIds ||= []);
  if (!ids.includes(taskId)) ids.push(taskId);
}

function forgetToolTaskId(tab: SessionTab, taskId: string): void {
  const ids = tab.toolTaskIds;
  if (!ids) return;
  tab.toolTaskIds = ids.filter((id) => id !== taskId);
}

function applySystemTaskNotification(tab: SessionTab, event: SystemTaskEvent): void {
  if (event.ambient || !event.task_id) return;
  // Завершенная задача больше не кандидат на остановку кнопкой стоп.
  if (event.status && event.status !== "running") forgetToolTaskId(tab, event.task_id);
  const task = tab.backgroundTasks.find((item) => item.id === event.task_id);
  if (!task) return;
  task.status = STATUS_BY_NAME[event.status ?? ""] ?? "stopped";
  if (event.summary) task.summary = event.summary;
  if (event.output_file) task.outputFile = event.output_file;
  task.finishedAt = Date.now();
}

/**
 * Полный набор живых фоновых задач: отсутствующие в нем считаем остановленными.
 * Новые задачи из этого события не заводим: в нем нет ни toolUseId, ни пути
 * лога, а надежный источник - результат Bash с "Command running in background"
 * и task_started для run_in_background.
 */
function applyTasksChanged(tab: SessionTab, tasks: unknown): void {
  if (!Array.isArray(tasks)) return;
  const liveIds = new Set<string>();
  for (const entry of tasks) {
    if (!entry || typeof entry !== "object") continue;
    const id = readString(entry as Record<string, unknown>, ["task_id", "taskId", "id"]);
    if (id) liveIds.add(id);
  }
  for (const task of tab.backgroundTasks) {
    if (task.status === "running" && !liveIds.has(task.id)) {
      task.status = "stopped";
      task.finishedAt = Date.now();
    }
  }
  tab.toolTaskIds = (tab.toolTaskIds ?? []).filter((id) => liveIds.has(id));
}

/** Ход завершен: его задачи больше не кандидаты на остановку кнопкой стоп. */
export function clearToolTaskIds(tab: SessionTab): void {
  tab.toolTaskIds = [];
}

/** Процесс CLI умер: его фоновые дети уже не работают. */
export function markRunningTasksStopped(tab: SessionTab): void {
  for (const task of tab.backgroundTasks) {
    if (task.status !== "running") continue;
    task.status = "stopped";
    task.finishedAt = Date.now();
  }
  tab.toolTaskIds = [];
}

function upsertTask(
  tab: SessionTab,
  patch: {
    id: string;
    toolUseId?: string;
    description?: string;
    command?: string;
    outputFile?: string;
    startedAt?: number;
  },
): BackgroundTask {
  let task = tab.backgroundTasks.find((item) => item.id === patch.id);
  if (!task) {
    pruneFinishedTasks(tab);
    task = {
      id: patch.id,
      description: patch.description ?? "Фоновая команда",
      status: "running",
      startedAt: patch.startedAt ?? Date.now(),
    };
    tab.backgroundTasks.push(task);
  }
  if (patch.toolUseId) task.toolUseId = patch.toolUseId;
  if (patch.description) task.description = patch.description;
  if (patch.command) task.command = patch.command;
  if (patch.outputFile) task.outputFile = patch.outputFile;
  if (patch.startedAt !== undefined && task.startedAt > patch.startedAt) task.startedAt = patch.startedAt;
  return task;
}

/** Завершенных задач копим не больше лимита: самые старые выпадают. */
function pruneFinishedTasks(tab: SessionTab): void {
  const finished = tab.backgroundTasks.filter((item) => item.status !== "running");
  if (finished.length <= FINISHED_TASKS_LIMIT) return;
  finished.sort((left, right) => left.startedAt - right.startedAt);
  const excess = new Set(finished.slice(0, finished.length - FINISHED_TASKS_LIMIT));
  tab.backgroundTasks = tab.backgroundTasks.filter((item) => !excess.has(item));
}

/** Находит исходный tool_use, чтобы взять из него команду и описание. */
function findToolUse(tab: SessionTab, toolUseId: string | undefined): DisplayMessage | undefined {
  if (!toolUseId) return undefined;
  return tab.messages.find(
    (message) => message.kind === "tool_use" && message.toolUseId === toolUseId,
  );
}

/** Фоновый Bash: в его tool_use явно стоит run_in_background: true. */
function isBackgroundBash(tab: SessionTab, toolUseId: string | undefined): boolean {
  const input = findToolUse(tab, toolUseId)?.input as { run_in_background?: boolean } | undefined;
  return input?.run_in_background === true;
}

function describeToolUse(
  tab: SessionTab,
  toolUseId: string | undefined,
): { command?: string; description?: string; startedAt?: number } {
  const use = findToolUse(tab, toolUseId);
  const input = use?.input as { command?: string; description?: string } | undefined;
  return {
    command: input?.command,
    description: clipDescription(input?.description) ?? describeCommand(input?.command),
    startedAt: use?.timestampMs,
  };
}

function describeCommand(command: string | undefined): string | undefined {
  if (!command) return undefined;
  const firstLine = command.split("\n").find((line) => line.trim().length > 0) ?? command;
  return clipDescription(firstLine);
}

function clipDescription(text: string | undefined): string | undefined {
  const trimmed = (text ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  return trimmed.length > DESCRIPTION_MAX_CHARS
    ? `${trimmed.slice(0, DESCRIPTION_MAX_CHARS - 1)}...`
    : trimmed;
}

function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}
