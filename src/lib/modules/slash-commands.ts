// Слеш-команды Claude Code: разбор служебных сообщений из транскрипта,
// каталог команд для подсказок (initialize-ответ CLI + локальные скиллы + кэш).

import { ref } from "vue";

import { applyInitializeModels } from "./models";

export interface CommandSuggestion {
  /** Имя со слэшем: "/model". */
  name: string;
  description: string;
  argumentHint: string;
}

export interface SlashCommandInvocation {
  name: string;
  args: string;
}

interface RawCommand {
  name: string;
  description?: string;
  argumentHint?: string;
}

const CACHE_KEY = "onto.commands-cache";

// Запасной список, пока нет ни кэша, ни initialize-ответа, ни локальных скиллов.
const FALLBACK_COMMANDS: CommandSuggestion[] = [
  { name: "/clear", description: "Очистить историю диалога", argumentHint: "" },
  { name: "/compact", description: "Сжать контекст диалога", argumentHint: "" },
  { name: "/config", description: "Настройки Claude Code", argumentHint: "" },
  { name: "/context", description: "Показать использование контекста", argumentHint: "" },
  { name: "/cost", description: "Показать расходы на сессию", argumentHint: "" },
  { name: "/model", description: "Сменить модель", argumentHint: "" },
  { name: "/permissions", description: "Настройки разрешений", argumentHint: "" },
  { name: "/plan", description: "Режим планирования", argumentHint: "" },
  { name: "/rename", description: "Переименовать сессию", argumentHint: "<имя>" },
  { name: "/review", description: "Ревью изменений", argumentHint: "" },
  { name: "/usage", description: "Лимиты и использование", argumentHint: "" },
];

/** Каталог для подсказок: запасной список, кэш initialize, локальные скиллы. */
export const commandCatalog = ref<CommandSuggestion[]>(loadInitialCatalog());

/** Транскрипт хранит вызов команды как XML-подобный текст с тегами. */
export function parseSlashCommandMessage(text: string): SlashCommandInvocation | null {
  if (!text.trimStart().startsWith("<command-name>")) return null;
  const name = readTag(text, "command-name");
  if (!name) return null;
  return { name, args: readTag(text, "command-args") };
}

/** Строка для показа: "/model sonnet". */
export function formatSlashCommand(invocation: SlashCommandInvocation): string {
  return invocation.args ? `${invocation.name} ${invocation.args}` : invocation.name;
}

/** Сообщение - вызов слеш-команды из каталога: "/context", "/model sonnet". */
export function isSlashCommandInput(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/") || trimmed.includes("\n")) return false;
  const token = trimmed.split(/\s/, 1)[0] ?? "";
  if (token.length < 2) return false;
  // /rename всегда уходит в Claude Code: он сам ведет имя сессии.
  if (token === "/rename") return true;
  const catalog = commandCatalog.value;
  if (catalog.length === 0) return /^\/[A-Za-z0-9_:-]+$/.test(token);
  return catalog.some((command) => command.name === token);
}

/** Одинаковые пробелы - для сравнения "/model  sonnet" и "/model sonnet". */
export function normalizeCommandText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

export interface LocalSlashCommand {
  /** Имя со слэшем: "/model". */
  name: string;
  args: string;
  raw: string;
}

// Команды, которые Onto выполняет сама, не ставя в очередь CLI. /rename
// идет через хостовый rename_session: у живой сессии он просит CLI, у
// спящей пишет custom-title, и сразу рассылает имя всем устройствам.
const LOCAL_COMMAND_NAMES: ReadonlySet<string> = new Set(["/model", "/context", "/rename"]);

/** Разбор ввода локальной слеш-команды; null для всего остального. */
export function parseLocalSlashCommand(text: string): LocalSlashCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/") || trimmed.includes("\n")) return null;
  const match = /^(\/\S+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  const name = match?.[1];
  if (!name || !LOCAL_COMMAND_NAMES.has(name)) return null;
  return { name, args: (match?.[2] ?? "").trim(), raw: trimmed };
}

/** Ответ на initialize несет авторитетный каталог команд с описаниями. */
export function applyInitializeResponse(requestId: string | undefined, payload: unknown): void {
  if (!requestId?.startsWith("initialize-")) return;
  const data = payload as { commands?: RawCommand[]; models?: unknown } | null;
  // Список моделей для выпадашки в шапке приходит вместе с командами.
  applyInitializeModels(data?.models);
  const commands = data?.commands;
  if (!Array.isArray(commands) || commands.length === 0) return;
  const next = commands.map(toSuggestion);
  // /rename ведет сам Claude Code; подсказка должна быть даже в урезанном каталоге.
  if (!next.some((command) => command.name === "/rename")) {
    const rename = FALLBACK_COMMANDS.find((command) => command.name === "/rename");
    if (rename) next.push(rename);
  }
  commandCatalog.value = next;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(commandCatalog.value));
  } catch {
    // Переполнение хранилища не критично: каталог останется в памяти.
  }
}

/** Локальные скиллы и команды дополняют каталог до запуска процесса. */
export function applyLocalCommands(local: RawCommand[]): void {
  const byName = new Map(commandCatalog.value.map((command) => [command.name, command]));
  for (const item of local.map(toSuggestion)) {
    const existing = byName.get(item.name);
    byName.set(item.name, {
      name: item.name,
      description: item.description || existing?.description || "",
      argumentHint: item.argumentHint || existing?.argumentHint || "",
    });
  }
  commandCatalog.value = [...byName.values()];
}

/** Подсказки под ввод: пока набирается только имя команды (без пробела). */
export function matchSlashCommands(input: string): CommandSuggestion[] {
  if (!input.startsWith("/") || /\s/.test(input)) return [];
  const prefix = input.toLowerCase();
  return commandCatalog.value
    .filter((command) => command.name.toLowerCase().startsWith(prefix))
    .slice(0, 10);
}

function loadInitialCatalog(): CommandSuggestion[] {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as CommandSuggestion[] | null;
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch {
    // Кэш мог устареть по формату: падаем на запасной список.
  }
  return [...FALLBACK_COMMANDS];
}

function toSuggestion(item: RawCommand): CommandSuggestion {
  const name = item.name.startsWith("/") ? item.name : `/${item.name}`;
  return { name, description: item.description ?? "", argumentHint: item.argumentHint ?? "" };
}

function readTag(text: string, tag: string): string {
  const found = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return found?.[1]?.trim() ?? "";
}
