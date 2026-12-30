import { call } from "./call";

/** MCP-сервер из конфигов пользователя или проекта (B9). */
export interface McpServerInfo {
  name: string;
  /** user | project | local */
  scope: string;
  /** stdio | http | sse | unknown */
  transport: string;
  summary: string;
  /** Конфигурация сервера как в файле. */
  config: unknown;
}

/** Скилл, кастомная команда или подагент (markdown с frontmatter). */
export interface CapabilityEntry {
  name: string;
  description: string;
  /** project | user */
  scope: string;
  argumentHint: string;
  model: string;
  tools: string;
  path: string;
}

/** Сломанный конфиг: файл и причина. */
export interface CapabilityIssue {
  source: string;
  message: string;
}

export interface SessionCapabilities {
  mcpServers: McpServerInfo[];
  skills: CapabilityEntry[];
  commands: CapabilityEntry[];
  agents: CapabilityEntry[];
  issues: CapabilityIssue[];
}

/** MCP-серверы, скиллы, команды и подагенты для папки сессии. */
export function listCapabilities(cwd?: string): Promise<SessionCapabilities> {
  return call<SessionCapabilities>("capabilities_list", { cwd: cwd ?? null });
}

/** Текст файла возможности для редактора. */
export function readCapabilityFile(cwd: string | undefined, path: string): Promise<string> {
  return call<string>("capability_file_read", { cwd: cwd ?? null, path });
}

/** Сохраняет правки редактора в файл возможности. */
export function writeCapabilityFile(
  cwd: string | undefined,
  path: string,
  content: string,
): Promise<void> {
  return call<void>("capability_file_write", { cwd: cwd ?? null, path, content });
}
