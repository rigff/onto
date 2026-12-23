// Заголовки сессий: короткое имя из первых слов первого сообщения и
// ручные переименования, которые важнее любого автоматического имени.
// Ручное имя ведет Claude Code записью custom-title в транскрипте; локальная
// карта лишь зеркалит его для мгновенного отображения на всех устройствах.

import { reactive } from "vue";

const LEGACY_TITLES_KEY = "onto.session-titles";
const TITLE_MAX_WORDS = 6;
const TITLE_MAX_CHARS = 48;

export const NEW_SESSION_TITLE = "Новая сессия";
/** Заглушка бэкенда, когда в транскрипте не нашлось ни текста, ни ai-title. */
export const UNTITLED_SESSION = "Без названия";

const customTitles = reactive<Record<string, string>>({});

/** Ручное имя сессии, если пользователь его задавал. */
export function customSessionTitle(sessionId: string): string | undefined {
  return customTitles[sessionId];
}

/** Имя для показа: ручное переименование важнее заголовка из транскрипта. */
export function sessionDisplayTitle(sessionId: string, fallback: string): string {
  return customTitles[sessionId] ?? fallback;
}

/** Зеркалит ручное имя с хоста; пустая строка убирает локальную запись. */
export function setCustomSessionTitle(sessionId: string, title: string): void {
  const trimmed = title.trim();
  if (trimmed) customTitles[sessionId] = trimmed;
  else delete customTitles[sessionId];
}

/** Сверяет зеркало с авторитетным списком хоста: сервер главнее локальной копии. */
export function reconcileCustomTitles(entries: { id: string; title: string }[]): void {
  for (const entry of entries) {
    if (entry.title && customTitles[entry.id] && customTitles[entry.id] !== entry.title) {
      customTitles[entry.id] = entry.title;
    }
  }
}

/**
 * Старые локальные имена из localStorage: один раз забираем их, чтобы
 * переслать на хост и не потерять имена, данные до общего хранилища.
 */
export function takeLegacyCustomTitles(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LEGACY_TITLES_KEY);
    if (!raw) return {};
    localStorage.removeItem(LEGACY_TITLES_KEY);
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [sessionId, title] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof title === "string" && title.trim().length > 0) result[sessionId] = title.trim();
    }
    return result;
  } catch {
    return {};
  }
}

/** Короткое имя из первых слов сообщения; null, если текста нет. */
export function deriveSessionTitle(text: string): string | null {
  const normalized = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[`*#>_\-\s]+/, "");
  if (!normalized) return null;
  const words = normalized.split(" ");
  const picked: string[] = [];
  let length = 0;
  for (const word of words) {
    if (picked.length >= TITLE_MAX_WORDS || length + word.length > TITLE_MAX_CHARS) break;
    picked.push(word);
    length += word.length + 1;
  }
  if (picked.length === 0) return normalized.slice(0, TITLE_MAX_CHARS);
  const joined = picked.join(" ").replace(/[,;:.!?-]+$/u, "");
  return picked.length < words.length ? `${joined}...` : joined;
}
