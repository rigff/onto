import { reactive } from "vue";

const MAX_HISTORY_ITEMS = 50;
const STORAGE_PREFIX = "onto.composer-history:";

function loadStoredHistory(): Record<string, string[]> {
  const loaded: Record<string, string[]> = {};
  if (typeof localStorage === "undefined") return loaded;
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
        if (!Array.isArray(parsed)) continue;
        const items = parsed
          .filter((item): item is string => typeof item === "string" && item.length > 0)
          .slice(-MAX_HISTORY_ITEMS);
        if (items.length > 0) loaded[key.slice(STORAGE_PREFIX.length)] = items;
      } catch {
        // Битый ключ пропускаем: остальные вкладки не страдают.
      }
    }
  } catch {
    // Хранилище недоступно: история проживет до перезапуска.
  }
  return loaded;
}

function writeStoredHistory(tabId: string, items: readonly string[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (items.length > 0) localStorage.setItem(STORAGE_PREFIX + tabId, JSON.stringify(items));
    else localStorage.removeItem(STORAGE_PREFIX + tabId);
  } catch {
    // Переполненное хранилище не критично: история проживет до перезапуска.
  }
}

// Отправленные реплики по вкладке: стрелки вверх/вниз в поле ввода листают
// их, как в терминале. Копится только текст, без вложений. Хранилище
// браузера переживает перезагрузку окна, поэтому листание работает и после нее.
const historyByTab = reactive<Record<string, string[]>>(loadStoredHistory());

/** Запоминает удачно отправленную реплику; подряд идущий дубль не копим. */
export function rememberSentMessage(tabId: string, text: string): void {
  const value = text.trim();
  if (value.length === 0) return;
  const list = historyByTab[tabId] ?? [];
  if (list[list.length - 1] !== value) list.push(value);
  if (list.length > MAX_HISTORY_ITEMS) list.splice(0, list.length - MAX_HISTORY_ITEMS);
  historyByTab[tabId] = list;
  writeStoredHistory(tabId, list);
}

/** История реплик вкладки от старых к новым. */
export function composerHistory(tabId: string): readonly string[] {
  return historyByTab[tabId] ?? [];
}

export function removeComposerHistory(tabId: string): void {
  delete historyByTab[tabId];
  writeStoredHistory(tabId, []);
}

/** Убирает историю вкладок, которых больше нет в рабочем пространстве. */
export function pruneComposerHistory(openTabIds: ReadonlySet<string>): void {
  for (const tabId of Object.keys(historyByTab)) {
    if (!openTabIds.has(tabId)) removeComposerHistory(tabId);
  }
}
