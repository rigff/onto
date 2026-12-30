// Список файлов под ответом агента: пути из вызовов инструментов и из
// текста самого ответа. Собирается на лету из ленты, поэтому работает и в
// живой сессии, и в истории с диска без изменений бэкенда.

import type { DisplayMessage } from "../types";
import { plural } from "./activity-summary";

export type MessageFileSource = "tools" | "mentions";
export type MessageFileOrigin = "edited" | "read" | "mentioned";
export type MessageFileChangeKind = "added" | "modified";
export type MessageFileTone = "blue" | "green" | "orange" | "amber" | "neutral";

export interface MessageFileEntry {
  /** Ключ дедупликации: нормализованный абсолютный путь. */
  key: string;
  /** Путь для показа: относительный от cwd, если файл внутри него. */
  path: string;
  /** Абсолютный путь для копирования и подсказки. */
  absolutePath: string;
  name: string;
  directory: string;
  tone: MessageFileTone;
  origin: MessageFileOrigin;
  /** Вид правки для цветной подписи в ленте: Write - создан, Edit - изменен. */
  changeKind?: MessageFileChangeKind;
  /** Инструменты, которые работали с файлом, в порядке появления. */
  tools: string[];
  mentioned: boolean;
  fromTools: boolean;
  /** Строка файла, к которой ведет «открыть в редакторе» (по последнему инструменту). */
  line?: number;
}

/** Поля ввода инструментов, в которых лежит путь к файлу. */
const TOOL_PATH_FIELDS: Record<string, readonly string[]> = {
  Read: ["file_path"],
  Write: ["file_path"],
  Edit: ["file_path"],
  MultiEdit: ["file_path"],
  NotebookEdit: ["notebook_path"],
};

const FILE_TONES: Record<string, MessageFileTone> = {
  ts: "blue", tsx: "blue", js: "blue", jsx: "blue", mjs: "blue", cjs: "blue",
  css: "blue", scss: "blue", less: "blue", html: "orange", htm: "orange",
  vue: "green", rs: "orange", py: "blue", go: "blue", java: "orange",
  kt: "orange", kts: "orange", swift: "orange", c: "blue", h: "blue",
  cpp: "blue", hpp: "blue", cs: "green", rb: "orange", php: "blue",
  json: "amber", jsonc: "amber", toml: "amber", yaml: "amber", yml: "amber",
  lock: "neutral", xml: "amber", sql: "amber", graphql: "amber",
  sh: "green", bash: "green", zsh: "green", bat: "green", cmd: "green", ps1: "blue",
  md: "neutral", mdx: "neutral", txt: "neutral", log: "neutral",
  png: "green", jpg: "green", jpeg: "green", gif: "green", webp: "green",
  ico: "green", svg: "amber", pdf: "neutral", dmg: "neutral", exe: "neutral",
  zip: "neutral", tar: "neutral", gz: "neutral", wasm: "amber",
};

const KNOWN_NAMES = new Set([
  "dockerfile", "makefile", "procfile", "gemfile", "rakefile",
  ".gitignore", ".gitattributes", ".env", ".npmrc", ".editorconfig",
]);

/** Расширения, которым можно верить без слеша: только имя файла в `кавычках`. */
const BARE_EXTENSIONS = new Set([
  "ts", "tsx", "jsx", "js", "mjs", "cjs", "vue", "rs", "py", "go", "java", "kt", "kts",
  "swift", "c", "h", "cpp", "hpp", "cs", "rb", "php", "json", "jsonc", "toml",
  "yaml", "yml", "md", "mdx", "txt", "sh", "bash", "zsh", "bat", "cmd", "ps1",
  "css", "scss", "sass", "less", "html", "htm", "xml", "sql", "graphql", "gql",
  "proto", "lock", "gradle", "ini", "cfg", "conf", "env", "dmg", "exe", "msi",
  "png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "wasm", "zip", "tar", "gz",
  "pdf", "docx", "xlsx", "pptx", "csv", "tsv",
]);

/** Точечные идентификаторы кода и имена продуктов, а не файлы. */
const DENIED_BARE = new Set([
  "node.js", "vue.js", "next.js", "nuxt.js", "react.js", "console.log", "console.error",
  "console.warn", "console.info", "console.debug", "process.env", "import.meta",
  "module.exports", "json.parse", "json.stringify", "object.keys", "object.values",
  "object.entries", "promise.all", "promise.allsettled", "math.max", "math.min",
  "math.round", "math.floor", "math.ceil", "document.body", "window.location",
]);

export function fileToneForName(name: string): MessageFileTone {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot <= 0) return "neutral";
  return FILE_TONES[lower.slice(dot + 1)] ?? "neutral";
}

export function formatMessageFilesCount(count: number): string {
  return `${count} ${plural(count, "файл", "файла", "файлов")}`;
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, "/");
}

function isAbsolutePath(value: string): boolean {
  return /^[A-Za-z]:\//.test(value) || value.startsWith("/");
}

function pathKey(value: string): string {
  return /^[A-Za-z]:\//.test(value) ? value.toLowerCase() : value;
}

function collapseSegments(value: string): string {
  const drive = /^([A-Za-z]:)\//.exec(value);
  const prefix = drive ? `${drive[1]}/` : value.startsWith("/") ? "/" : "";
  const rest = value.slice(prefix.length);
  const parts: string[] = [];
  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(segment);
  }
  return prefix + parts.join("/");
}

/** Убирает кавычки, скобки, хвост :строка и завершающую пунктуацию. */
function cleanPathToken(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1);
  value = value.replace(/^[("'`«[]+/, "").replace(/[)"'`»\]}.,;!?]+$/, "");
  value = value.replace(/#.*$/, "");
  value = value.replace(/:\d+(?::\d+)?$/, "");
  return value.replace(/[.,;:]+$/, "");
}

interface ResolvedPath {
  key: string;
  display: string;
  absolute: string;
}

function resolveFilePath(rawPath: string, cwd?: string): ResolvedPath | null {
  const cleaned = normalizeSlashes(cleanPathToken(rawPath));
  if (!cleaned) return null;
  const cwdNormalized = cwd ? normalizeSlashes(cwd).replace(/\/+$/, "") : "";
  let absolute = cleaned;
  if (!isAbsolutePath(cleaned)) {
    if (!cwdNormalized) {
      return { key: pathKey(collapseSegments(cleaned)), display: collapseSegments(cleaned), absolute: cleaned };
    }
    absolute = `${cwdNormalized}/${cleaned}`;
  }
  absolute = collapseSegments(absolute);
  const key = pathKey(absolute);
  let display = absolute;
  if (cwdNormalized) {
    const cwdKey = pathKey(cwdNormalized);
    if (key.startsWith(`${cwdKey}/`)) display = absolute.slice(cwdNormalized.length + 1);
  }
  return { key, display: display || cleaned, absolute };
}

function splitDisplayPath(display: string): { name: string; directory: string } {
  const slash = display.lastIndexOf("/");
  if (slash < 0) return { name: display, directory: "" };
  return { name: display.slice(slash + 1), directory: display.slice(0, slash) };
}

function isFileCandidate(token: string, allowBare: boolean): boolean {
  if (!token || token.length > 400) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(token) || token.startsWith("mailto:")) return false;
  if (/[\s()[\]{}`"'<>|?*=;,]/.test(token)) return false;
  if (token.endsWith("/") || token.endsWith("\\")) return false;
  const hasSeparator = /[\\/]/.test(token);
  if (!hasSeparator && !allowBare) return false;
  const base = token.split(/[\\/]/).pop() ?? "";
  if (!base || base === "." || base === "..") return false;
  const lower = base.toLowerCase();
  if (!hasSeparator && DENIED_BARE.has(lower)) return false;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return hasSeparator && KNOWN_NAMES.has(lower);
  const extension = lower.slice(dot + 1);
  if (!/^[a-z0-9]{1,8}$/.test(extension) || !/[a-z]/.test(extension)) return false;
  return hasSeparator || BARE_EXTENSIONS.has(extension);
}

function createEntry(resolved: ResolvedPath, origin: MessageFileOrigin): MessageFileEntry {
  const { name, directory } = splitDisplayPath(resolved.display);
  return {
    key: resolved.key,
    path: resolved.display,
    absolutePath: resolved.absolute,
    name,
    directory,
    tone: fileToneForName(name),
    origin,
    tools: [],
    mentioned: false,
    fromTools: false,
  };
}

function addEntry(
  target: Map<string, MessageFileEntry>,
  rawPath: string,
  cwd: string | undefined,
  origin: MessageFileOrigin,
): MessageFileEntry | null {
  const resolved = resolveFilePath(rawPath, cwd);
  if (!resolved) return null;
  const existing = target.get(resolved.key);
  if (existing) return existing;
  const entry = createEntry(resolved, origin);
  target.set(resolved.key, entry);
  return entry;
}

/** Строка из вывода `cat -n` в результате Edit/Write: первая пронумерованная строка. */
function snippetStartLine(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const match = /^[ \t]*(\d+)[\t→]/m.exec(text);
  if (!match?.[1]) return undefined;
  const line = Number(match[1]);
  return Number.isFinite(line) && line > 0 ? line : undefined;
}

function toolTargetLine(
  toolName: string,
  input: Record<string, unknown>,
  resultText: string | undefined,
): number | undefined {
  if (toolName === "Read") {
    const offset = input.offset;
    return typeof offset === "number" && Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : undefined;
  }
  if (toolName === "Write") return 1;
  if (toolName === "Edit" || toolName === "MultiEdit" || toolName === "NotebookEdit") {
    return snippetStartLine(resultText);
  }
  return undefined;
}

function entryFromTools(
  target: Map<string, MessageFileEntry>,
  message: DisplayMessage,
  knownByName: Map<string, string>,
  resultTexts: ReadonlyMap<string, string>,
  cwd?: string,
): void {
  const toolName = message.toolName ?? message.text;
  const fields = TOOL_PATH_FIELDS[toolName];
  if (!fields || !message.input || typeof message.input !== "object") return;
  const input = message.input as Record<string, unknown>;
  const resultText = message.toolUseId ? resultTexts.get(message.toolUseId) : undefined;
  const targetLine = toolTargetLine(toolName, input, resultText);
  for (const field of fields) {
    const value = input[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const edited = toolName !== "Read";
    const entry = addEntry(target, value, cwd, edited ? "edited" : "read");
    if (!entry) continue;
    entry.fromTools = true;
    knownByName.set(entry.name.toLowerCase(), entry.absolutePath);
    if (!entry.tools.includes(toolName)) entry.tools.push(toolName);
    if (edited) {
      entry.origin = "edited";
      // Write по уже измененному файлу - это правка, а не создание.
      entry.changeKind =
        toolName === "Write" && entry.changeKind !== "modified" ? "added" : "modified";
    } else if (entry.origin === "mentioned") entry.origin = "read";
    if (targetLine !== undefined) entry.line = targetLine;
  }
}

function addMention(
  target: Map<string, MessageFileEntry>,
  raw: string,
  cwd: string | undefined,
  allowBare: boolean,
  knownByName: ReadonlyMap<string, string>,
): void {
  const cleaned = cleanPathToken(raw);
  if (!isFileCandidate(cleaned, allowBare)) return;
  // Упоминание без пути ("MessageFileItem.vue") почти всегда про файл,
  // который уже принесли инструменты: сначала ищем в этом ответе, потом в прошлых.
  if (!/[\\/]/.test(cleaned)) {
    const lower = cleaned.toLowerCase();
    for (const entry of target.values()) {
      if (entry.name.toLowerCase() === lower) {
        entry.mentioned = true;
        return;
      }
    }
    const knownPath = knownByName.get(lower);
    if (knownPath) {
      const entry = addEntry(target, knownPath, cwd, "mentioned");
      if (entry) entry.mentioned = true;
      return;
    }
  }
  const entry = addEntry(target, cleaned, cwd, "mentioned");
  if (entry) entry.mentioned = true;
}

interface MentionCandidate {
  raw: string;
  allowBare: boolean;
}

interface CachedMentions {
  text: string;
  items: MentionCandidate[];
}

/** Извлеченные из текста ответа кандидаты в файлы: regex-разбор длинных
 *  ответов кэшируется по объекту сообщения, чтобы пересборка файлов на
 *  каждое новое событие не пересканировала всю историю заново. */
const mentionsCache = new WeakMap<DisplayMessage, CachedMentions>();

function extractMentions(text: string): MentionCandidate[] {
  const withoutFences = text.replace(/```[\s\S]*?```/g, " ");
  const items: MentionCandidate[] = [];
  let match: RegExpExecArray | null;
  const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/g;
  while ((match = linkPattern.exec(withoutFences)) !== null) {
    const targetText = (match[1] ?? "").trim().replace(/^<|>$/g, "").split(/\s+/)[0] ?? "";
    items.push({ raw: targetText, allowBare: true });
  }
  const inlinePattern = /`([^`\n]+)`/g;
  while ((match = inlinePattern.exec(withoutFences)) !== null) {
    items.push({ raw: match[1] ?? "", allowBare: true });
  }
  const plain = withoutFences
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/`[^`\n]+`/g, " ");
  const wordPattern = /[^\s]+/g;
  while ((match = wordPattern.exec(plain)) !== null) {
    const token = match[0] ?? "";
    if (!/[\\/]/.test(token)) continue;
    items.push({ raw: token, allowBare: false });
  }
  return items;
}

function collectMentionsInto(
  target: Map<string, MessageFileEntry>,
  message: DisplayMessage,
  cwd: string | undefined,
  knownByName: ReadonlyMap<string, string>,
): void {
  const text = message.text;
  let cached = mentionsCache.get(message);
  if (!cached || cached.text !== text) {
    cached = { text, items: extractMentions(text) };
    mentionsCache.set(message, cached);
  }
  for (const candidate of cached.items) {
    addMention(target, candidate.raw, cwd, candidate.allowBare, knownByName);
  }
}

/**
 * Файлы для каждого текстового ответа агента. Инструменты копятся с прошлого
 * ответа (или начала хода) и прикладываются к следующему ответу; файлы,
 * упомянутые в тексте, объединяются с ними без повторов.
 */
export function buildMessageFiles(messages: DisplayMessage[], cwd?: string): Map<string, MessageFileEntry[]> {
  const result = new Map<string, MessageFileEntry[]>();
  const knownByName = new Map<string, string>();
  // Результаты инструментов несут номера строк правки: собираем их заранее,
  // потому что строки результата могут идти и до повторного вызова.
  const resultTexts = new Map<string, string>();
  for (const message of messages) {
    if (message.kind === "tool_result" && message.toolUseId) {
      resultTexts.set(message.toolUseId, message.text);
    }
  }
  let pendingTools = new Map<string, MessageFileEntry>();
  for (const message of messages) {
    if (message.kind === "user" || message.kind === "compact_summary") {
      pendingTools = new Map();
      continue;
    }
    if (message.kind === "tool_use") {
      entryFromTools(pendingTools, message, knownByName, resultTexts, cwd);
      continue;
    }
    if (message.kind !== "assistant") continue;
    const merged = new Map(pendingTools);
    if (!message.isError) collectMentionsInto(merged, message, cwd, knownByName);
    if (!message.isError && merged.size > 0) result.set(message.id, [...merged.values()]);
    pendingTools = new Map();
  }
  return result;
}

export function filterMessageFiles(
  files: MessageFileEntry[],
  source: MessageFileSource | "all",
): MessageFileEntry[] {
  if (source === "all") return files;
  if (source === "tools") return files.filter((file) => file.fromTools);
  // Оригин не подменяем: файл, прочитанный инструментом и упомянутый в тексте,
  // в фильтре "Текст" остается "прочитан", а не превращается в "упомянут".
  return files.filter((file) => file.mentioned);
}
