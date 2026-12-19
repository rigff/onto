// Заголовки сессий: короткое имя из первых слов первого сообщения и
// ручные переименования, которые важнее любого автоматического имени.

import { reactive } from "vue";

const CUSTOM_TITLES_KEY = "onto.session-titles";
const TITLE_MAX_WORDS = 6;
const TITLE_MAX_CHARS = 48;

export const NEW_SESSION_TITLE = "Новая сессия";
/** Заглушка бэкенда, когда в транскрипте не нашлось ни текста, ни ai-title. */
export const UNTITLED_SESSION = "Без названия";

const customTitles = reactive<Record<string, string>>(loadCustomTitles());

/** Ручное имя сессии, если пользователь его задавал. */
export function customSessionTitle(sessionId: string): string | undefined {
  return customTitles[sessionId];
}

/** Имя для показа: ручное переименование важнее заголовка из транскрипта. */
export function sessionDisplayTitle(sessionId: string, fallback: string): string {
  return customTitles[sessionId] ?? fallback;
}

/** Сохраняет ручное имя; пустая строка возвращает автоматический заголовок. */
export function setCustomSessionTitle(sessionId: string, title: string): void {
  const trimmed = title.trim();
  if (trimmed) {
    customTitles[sessionId] = trimmed;
  } else {
    delete customTitles[sessionId];
  }
  persistCustomTitles();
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

function loadCustomTitles(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_TITLES_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const result: Record<string, string> = {};
    for (const [sessionId, title] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof title === "string" && title.trim().length > 0) result[sessionId] = title;
    }
    return result;
  } catch {
    return {};
  }
}

function persistCustomTitles(): void {
  try {
    localStorage.setItem(CUSTOM_TITLES_KEY, JSON.stringify(customTitles));
  } catch {
    // Переполнение хранилища не критично: имена останутся до перезапуска.
  }
}
