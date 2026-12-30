// Поиск по всей истории сессий (B6): локальный индекс транскриптов на хосте.

import { call } from "./call";

export interface HistorySearchHit {
  sessionId: string;
  title: string;
  cwd: string;
  /** user | assistant. */
  role: string;
  /** Кусок текста вокруг совпадения. */
  snippet: string;
  timestampMs?: number | null;
}

export interface HistorySearchResponse {
  hits: HistorySearchHit[];
  /** Сколько всего сообщений подошло (hits может быть обрезан лимитом). */
  total: number;
  scannedSessions: number;
}

export function searchHistory(
  query: string,
  options: { cwd?: string; sinceMs?: number; limit?: number } = {},
): Promise<HistorySearchResponse> {
  return call<HistorySearchResponse>("search_history", {
    query,
    cwd: options.cwd ?? null,
    sinceMs: options.sinceMs ?? null,
    limit: options.limit ?? null,
  });
}
