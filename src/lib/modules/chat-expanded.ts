// Раскрытые пользователем группы и карточки ленты: состояние живет вне
// компонентов, чтобы раскрытие переживало пересборку записей (приход
// текста ассистента превращает живой хвост в группу и не должен
// размонтировать то, что пользователь читает). Хранилище браузера
// переживает перезагрузку окна, поэтому раскрытые группы не схлопываются.
import { ref } from "vue";

const STORAGE_KEY = "onto.chat-expanded";
const MAX_STORED_KEYS = 500;

function loadExpandedKeys(): Set<string> {
  const loaded = new Set<string>();
  if (typeof localStorage === "undefined") return loaded;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    if (Array.isArray(parsed)) {
      for (const key of parsed) {
        if (typeof key === "string" && key) loaded.add(key);
      }
    }
  } catch {
    // Битое хранилище не должно ломать ленту: раскрытия начнутся с чистого листа.
  }
  return loaded;
}

function persistExpandedKeys(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const keys = [...expandedKeys];
    const trimmed = keys.length > MAX_STORED_KEYS ? keys.slice(keys.length - MAX_STORED_KEYS) : keys;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Переполненное хранилище не критично: раскрытия проживут до перезапуска.
  }
}

const expandedKeys = loadExpandedKeys();

/** Сигнал массового раскрытия или сворачивания групп (Shift+клик по шапке). */
export const expandAllGroups = ref<{ version: number; expanded: boolean } | null>(null);

export function isChatExpanded(key: string): boolean {
  return expandedKeys.has(key);
}

export function rememberChatExpanded(key: string, expanded: boolean): void {
  if (expanded === expandedKeys.has(key)) return;
  if (expanded) expandedKeys.add(key);
  else expandedKeys.delete(key);
  persistExpandedKeys();
}

export function forgetChatExpanded(keys: Iterable<string>): void {
  let changed = false;
  for (const key of keys) {
    if (expandedKeys.delete(key)) changed = true;
  }
  if (changed) persistExpandedKeys();
}

/** Shift+клик по шапке группы раскрывает или сворачивает все группы ленты. */
export function toggleAllChatGroups(expanded: boolean): void {
  expandAllGroups.value = {
    version: (expandAllGroups.value?.version ?? 0) + 1,
    expanded,
  };
}
