// Служебные <task-notification> из транскрипта: Claude Code вставляет их
// user-сообщением, когда завершается фоновая задача. Показываем компактно
// вместо сырого XML.

export interface TaskNotification {
  id: string;
  status: string;
  summary: string;
  toolUseId?: string;
  taskType?: string;
  outputFile?: string;
}

const STATUS_LABELS: Record<string, string> = {
  stopped: "остановлена",
  completed: "завершена",
  failed: "завершилась с ошибкой",
};

export function parseTaskNotification(text: string): TaskNotification | null {
  if (!text.trimStart().startsWith("<task-notification>")) return null;
  return {
    id: tag(text, "task-id"),
    status: tag(text, "status"),
    summary: tag(text, "summary"),
    toolUseId: tag(text, "tool-use-id") || undefined,
    taskType: tag(text, "task-type") || undefined,
    outputFile: tag(text, "output-file") || undefined,
  };
}

export function describeTaskNotification(notification: TaskNotification): string {
  const status = STATUS_LABELS[notification.status] ?? notification.status;
  const head = `Фоновая задача${notification.id ? ` ${notification.id}` : ""}: ${status || "статус неизвестен"}`;
  return notification.summary ? `${head}\n${notification.summary}` : head;
}

function tag(text: string, name: string): string {
  const found = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return found?.[1]?.trim() ?? "";
}

/**
 * Служебные пометки о прерывании запроса: Claude Code пишет их
 * user-сообщением, когда пользователь нажал Esc или "Стоп".
 */
export function parseInterruptMessage(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[Request interrupted by user")) return null;
  return trimmed.includes("for tool use")
    ? "Запрос прерван пользователем (во время вызова инструмента)"
    : "Запрос прерван пользователем";
}

/**
 * Ошибка API (переполнение контекста, 400/429/5xx и т.п.) попадает в
 * транскрипт как user-сообщение "API Error: ...". Такие надо выделять.
 */
export function isApiErrorMessage(text: string): boolean {
  return text.trimStart().startsWith("API Error:");
}

/**
 * Вывод локальной слеш-команды (например, /model): транскрипт пишет его
 * user-сообщением в обертке <local-command-stdout>. Возвращаем текст без тегов.
 */
export function parseLocalCommandOutput(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("<local-command-stdout>")) {
    return tag(trimmed, "local-command-stdout") || null;
  }
  if (trimmed.startsWith("<local-command-stderr>")) {
    return tag(trimmed, "local-command-stderr") || null;
  }
  return null;
}

export interface SetModelNotice {
  /** Значение выбора, если CLI его назвал: "sonnet", "opus"... */
  value?: string;
  /** Реальное имя модели: "deepseek-flash[1m]". */
  resolved?: string;
}

/**
 * Вывод команды /model: "Set model to sonnet (deepseek-flash[1m])",
 * "Set model to deepseek-flash[1m] for this session only" и подобные.
 */
export function parseSetModelOutput(text: string): SetModelNotice | null {
  const clean = text
    .replace(/\u001b\[[0-9;]*m/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const match = /^Set model to\s+([^\s(]+)(?:\s+\(([^)]+)\))?/i.exec(clean);
  if (!match) return null;
  const value = match[1]?.replace(/\.$/, "");
  const resolved = match[2]?.trim();
  return { value: value || undefined, resolved: resolved || undefined };
}
