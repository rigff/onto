// Подпись фазы running: что делает выполняемый инструмент, в настоящем времени.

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
