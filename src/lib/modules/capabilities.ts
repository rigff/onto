// Возможности сессии (B9): переключатели MCP-серверов по сессиям и подписи.
// Выключенный сервер исключается из запуска процесса (--mcp-config со строгим
// режимом), разрешенный без подтверждения получает правило mcp__<имя>.

import { reactive } from "vue";

const STORAGE_KEY = "onto.mcp-session-toggles";

export interface McpSessionToggles {
  disabled: string[];
  allowed: string[];
}

function cleanNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names = raw.filter((item): item is string => typeof item === "string");
  return [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 0))];
}

function sanitize(raw: unknown): McpSessionToggles | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const toggles: McpSessionToggles = {
    disabled: cleanNames(source.disabled),
    allowed: cleanNames(source.allowed),
  };
  return toggles.disabled.length > 0 || toggles.allowed.length > 0 ? toggles : null;
}

function loadToggles(): Record<string, McpSessionToggles> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const result: Record<string, McpSessionToggles> = {};
    for (const [sessionId, value] of Object.entries(raw as Record<string, unknown>)) {
      const toggles = sanitize(value);
      if (toggles) result[sessionId] = toggles;
    }
    return result;
  } catch {
    return {};
  }
}

export const mcpSessionToggles = reactive<Record<string, McpSessionToggles>>(loadToggles());

function persist(): void {
  try {
    if (Object.keys(mcpSessionToggles).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(mcpSessionToggles));
  } catch {
    // Хранилище недоступно: переключатели проживут до перезапуска.
  }
}

function write(sessionId: string, next: McpSessionToggles): void {
  if (next.disabled.length === 0 && next.allowed.length === 0) delete mcpSessionToggles[sessionId];
  else mcpSessionToggles[sessionId] = next;
  persist();
}

/** Тумблеры изменили после старта процесса сессии: флаги запуска применит
 *  только перезапуск процесса (или следующий его запуск). */
export const mcpRestartPending = reactive<Record<string, boolean>>({});

export function isMcpRestartPending(sessionId: string): boolean {
  return mcpRestartPending[sessionId] === true;
}

export function markMcpRestartApplied(sessionId: string): void {
  delete mcpRestartPending[sessionId];
}

export function mcpTogglesFor(sessionId: string): McpSessionToggles {
  const current = mcpSessionToggles[sessionId];
  return { disabled: [...(current?.disabled ?? [])], allowed: [...(current?.allowed ?? [])] };
}

/** Включен ли сервер в этой сессии (по умолчанию включены все). */
export function isMcpServerEnabled(sessionId: string, name: string): boolean {
  return !(mcpSessionToggles[sessionId]?.disabled ?? []).includes(name);
}

/** Разрешены ли инструменты сервера без подтверждения в этой сессии. */
export function isMcpServerAllowed(sessionId: string, name: string): boolean {
  return (mcpSessionToggles[sessionId]?.allowed ?? []).includes(name);
}

export function setMcpServerEnabled(sessionId: string, name: string, enabled: boolean): void {
  const current = mcpTogglesFor(sessionId);
  const disabled = new Set(current.disabled);
  if (enabled) disabled.delete(name);
  else disabled.add(name);
  // Выключенный сервер не может остаться разрешенным без подтверждения.
  const allowed = enabled ? current.allowed : current.allowed.filter((item) => item !== name);
  write(sessionId, { disabled: [...disabled], allowed });
  mcpRestartPending[sessionId] = true;
}

export function setMcpServerAllowed(sessionId: string, name: string, allowed: boolean): void {
  const current = mcpTogglesFor(sessionId);
  if (!allowed && !current.allowed.includes(name)) return;
  if (current.disabled.includes(name)) return;
  const set = new Set(current.allowed);
  if (allowed) set.add(name);
  else set.delete(name);
  write(sessionId, { disabled: current.disabled, allowed: [...set] });
  mcpRestartPending[sessionId] = true;
}

export function clearMcpToggles(sessionId: string): void {
  if (!(sessionId in mcpSessionToggles)) return;
  delete mcpSessionToggles[sessionId];
  persist();
}

/** Поля запроса start_session: выключенные и разрешенные MCP-серверы. */
export function mcpStartArgs(sessionId: string): {
  disabledMcpServers?: string[];
  allowedMcpServers?: string[];
} {
  const toggles = mcpSessionToggles[sessionId];
  if (!toggles) return {};
  const args: { disabledMcpServers?: string[]; allowedMcpServers?: string[] } = {};
  if (toggles.disabled.length > 0) args.disabledMcpServers = [...toggles.disabled];
  const allowed = toggles.allowed.filter((name) => !toggles.disabled.includes(name));
  if (allowed.length > 0) args.allowedMcpServers = allowed;
  return args;
}

/** Короткая подпись уровня конфига. */
export function capabilityScopeLabel(scope: string): string {
  if (scope === "project") return "проект";
  if (scope === "local") return "локально";
  if (scope === "user") return "пользователь";
  return scope;
}

/** Подпись транспорта MCP-сервера. */
export function mcpTransportLabel(transport: string): string {
  if (transport === "stdio") return "команда";
  if (transport === "http") return "http";
  if (transport === "sse") return "sse";
  return "неизвестно";
}
