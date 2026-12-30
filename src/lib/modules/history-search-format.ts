// Чистая логика поиска по истории (B6): разбивка сниппета на подсвеченные
// части, подписи роли и папки, периоды фильтра по дате.

export type HistoryPeriod = "all" | "today" | "week" | "month";

export const HISTORY_PERIOD_CHOICES: Array<{ id: HistoryPeriod; label: string }> = [
  { id: "all", label: "Всё время" },
  { id: "today", label: "Сегодня" },
  { id: "week", label: "7 дней" },
  { id: "month", label: "30 дней" },
];

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TOKENS = 8;

export interface SnippetPart {
  text: string;
  hit: boolean;
}

export function queryTokens(query: string): string[] {
  const tokens: string[] = [];
  for (const word of query.split(/\s+/)) {
    const token = word.trim().toLowerCase();
    if (token.length === 0 || tokens.includes(token)) continue;
    tokens.push(token);
    if (tokens.length >= MAX_TOKENS) break;
  }
  return tokens;
}

/** Сниппет на куски: совпадения любого слова запроса подсвечиваются. */
export function snippetParts(text: string, query: string): SnippetPart[] {
  const tokens = queryTokens(query);
  if (tokens.length === 0 || text.length === 0) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const token of tokens) {
    let from = 0;
    while (lower.length === text.length) {
      const index = lower.indexOf(token, from);
      if (index < 0) break;
      ranges.push([index, index + token.length]);
      from = index + token.length;
    }
  }
  if (ranges.length === 0) return [{ text, hit: false }];
  ranges.sort((left, right) => left[0] - right[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of ranges) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const parts: SnippetPart[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) parts.push({ text: text.slice(cursor, start), hit: false });
    parts.push({ text: text.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts;
}

export function historyRoleLabel(role: string): string {
  return role === "user" ? "вы" : "Claude";
}

/** Короткое имя папки из пути. */
export function folderLabel(cwd: string): string {
  const parts = cwd.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || cwd;
}

/** Начало периода для фильтра по дате; null - без ограничения. */
export function sinceMsFor(period: HistoryPeriod, now = Date.now()): number | null {
  if (period === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  if (period === "week") return now - 7 * DAY_MS;
  if (period === "month") return now - 30 * DAY_MS;
  return null;
}
