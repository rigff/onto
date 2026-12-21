// Человекочитаемое описание вызова инструмента для карточки в чате:
// заголовок вида Bash(git status), подсказка и содержимое разворота.

import { plural } from "./activity-summary";
import { diffStats, lineDiff, type DiffLine } from "./diff";

export type ToolDetail =
  | { kind: "diff"; lines: DiffLine[]; filePath: string }
  | { kind: "text"; text: string }
  | { kind: "json"; text: string };

export interface ToolView {
  /** Короткий заголовок в скобках: команда, путь, паттерн. */
  summary: string;
  /** Полная подпись для всплывающей подсказки (например, весь путь файла). */
  title?: string;
  /** Подсказка справа в заголовке: описание, статистика диффа. */
  hint?: string;
  /** Содержимое развернутой карточки. */
  detail?: ToolDetail;
}

const SUMMARY_MAX_CHARS = 90;
const PATH_SUMMARY_MAX_CHARS = 48;

const TASK_STATUS_LABELS: Record<string, string> = {
  pending: "открыта",
  in_progress: "в работе",
  completed: "готова",
  deleted: "удалена",
};

const TOOL_NAME_LABELS: Record<string, string> = {
  Task: "Подагент",
  Agent: "Подагент",
  TaskGet: "Карточка задачи",
  TaskStop: "Остановка задачи",
  TaskOutput: "Вывод задачи",
};

/** Читаемое имя инструмента для шапки карточки. */
export function displayToolName(name: string): string {
  return TOOL_NAME_LABELS[name] ?? name;
}

/**
 * Путь для шапки: длинный Windows-путь обрезается по каталогу, чтобы имя
 * файла всегда оставалось видимым; полный путь уходит в title.
 */
export function pathSummary(fullPath: string): string {
  if (fullPath.length <= PATH_SUMMARY_MAX_CHARS) return fullPath;
  const parts = fullPath.split(/[\\/]/);
  const base = parts.pop() ?? fullPath;
  const dir = parts.join("\\");
  if (!dir) return base;
  const tail = dir.length > 24 ? `…${dir.slice(-24)}` : dir;
  return `${base} · ${tail}`;
}

export function describeToolCall(name: string, input: unknown): ToolView {
  const fields = asRecord(input);
  if (!fields) {
    const pretty = JSON.stringify(input ?? null, null, 2);
    return { summary: oneLine(pretty), detail: { kind: "json", text: pretty } };
  }
  switch (name) {
    case "Bash": {
      const command = asString(fields.command);
      return {
        summary: oneLine(command),
        title: command,
        hint: asString(fields.description) || undefined,
        detail: { kind: "text", text: command },
      };
    }
    case "Task":
    case "Agent": {
      const prompt = asString(fields.prompt);
      const description = asString(fields.description);
      return {
        summary: description || oneLine(prompt) || "вызов подагента",
        title: prompt || undefined,
        hint: asString(fields.subagent_type) || undefined,
        detail: prompt ? { kind: "text", text: prompt } : undefined,
      };
    }
    case "Read": {
      const filePath = asString(fields.file_path);
      const offset = asNumber(fields.offset);
      const limit = asNumber(fields.limit);
      const start = offset !== undefined && offset > 0 ? offset : 1;
      const hint = limit
        ? `строки ${start}-${start + limit - 1}`
        : offset
          ? `с строки ${offset}`
          : undefined;
      return { summary: pathSummary(filePath), title: filePath, hint };
    }
    case "Edit": {
      const filePath = asString(fields.file_path);
      const lines = lineDiff(asString(fields.old_string), asString(fields.new_string));
      const stats = diffStats(lines);
      const replaceAll = fields.replace_all === true ? " · все вхождения" : "";
      return {
        summary: pathSummary(filePath),
        title: filePath,
        hint: `+${stats.added} -${stats.removed}${replaceAll}`,
        detail: { kind: "diff", lines, filePath },
      };
    }
    case "Write": {
      const filePath = asString(fields.file_path);
      const lines = asString(fields.content)
        .split("\n")
        .map((text): DiffLine => ({ kind: "add", text }));
      const count = lines.length;
      return {
        summary: pathSummary(filePath),
        title: filePath,
        hint: `+${count} ${plural(count, "строка", "строки", "строк")}`,
        detail: { kind: "diff", lines, filePath },
      };
    }
    case "Glob":
    case "Grep":
      return { summary: asString(fields.pattern), hint: asString(fields.path) || undefined };
    case "WebFetch":
      return {
        summary: asString(fields.url),
        detail: fields.prompt ? { kind: "text", text: asString(fields.prompt) } : undefined,
      };
    case "WebSearch":
      return { summary: asString(fields.query) };
    case "TaskCreate": {
      const description = asString(fields.description);
      return {
        summary: asString(fields.subject),
        detail: description ? { kind: "text", text: description } : undefined,
      };
    }
    case "TaskUpdate": {
      const status = asString(fields.status);
      return { summary: `#${asString(fields.taskId)} → ${TASK_STATUS_LABELS[status] ?? status}` };
    }
    case "TaskGet":
    case "TaskStop":
      return { summary: `задача #${asString(fields.taskId)}` };
    case "TaskOutput": {
      const taskId = asString(fields.taskId);
      const mode = fields.block === true ? "с ожиданием завершения" : "без ожидания";
      return {
        summary: taskId ? `задача #${taskId}` : "фоновая задача",
        detail: {
          kind: "text",
          text: `Вывод фоновой задачи${taskId ? ` #${taskId}` : ""} (${mode})`,
        },
      };
    }
    case "EnterPlanMode":
      return { summary: "включить режим планирования" };
    case "ExitPlanMode":
      return { summary: "план готов" };
    case "AskUserQuestion": {
      const questions = Array.isArray(fields.questions)
        ? (fields.questions as Array<{ question?: string }>)
        : [];
      return { summary: oneLine(questions[0]?.question ?? "вопрос") };
    }
    default: {
      const pretty = JSON.stringify(input, null, 2);
      return { summary: shortFieldSummary(fields), detail: { kind: "json", text: pretty } };
    }
  }
}

const SUMMARY_FIELD_ORDER = [
  "description",
  "command",
  "prompt",
  "query",
  "path",
  "file_path",
  "url",
  "subject",
  "name",
];

/** Короткая подпись для незнакомого или MCP-инструмента: первое осмысленное
 *  строковое поле вместо сырого JSON в шапке. */
function shortFieldSummary(fields: Record<string, unknown>): string {
  for (const key of SUMMARY_FIELD_ORDER) {
    const value = fields[key];
    if (typeof value === "string" && value.trim()) return oneLine(value);
  }
  for (const value of Object.values(fields)) {
    if (typeof value === "string" && value.trim()) return oneLine(value);
  }
  return "вызов";
}

/** Схлопывает многострочный текст в одну строку с усечением. */
export function oneLine(text: string, maxChars = SUMMARY_MAX_CHARS): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
