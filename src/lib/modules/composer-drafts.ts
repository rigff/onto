import { reactive } from "vue";

// Черновики поля ввода по id вкладки: переключение вкладок и переход в
// настройки не должны уносить набранный текст в чужую сессию. Хранилище
// браузера переживает перезагрузку окна, поэтому недописанное сообщение
// не пропадает при случайном обновлении.
const STORAGE_PREFIX = "onto.composer-draft:";

function loadStoredDrafts(): Record<string, string> {
  const loaded: Record<string, string> = {};
  if (typeof localStorage === "undefined") return loaded;
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const text = localStorage.getItem(key);
      if (text) loaded[key.slice(STORAGE_PREFIX.length)] = text;
    }
  } catch {
    // Хранилище недоступно или повреждено: черновики живут только в памяти.
  }
  return loaded;
}

const drafts = reactive<Record<string, string>>(loadStoredDrafts());

function writeStoredDraft(tabId: string, text: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (text.length > 0) localStorage.setItem(STORAGE_PREFIX + tabId, text);
    else localStorage.removeItem(STORAGE_PREFIX + tabId);
  } catch {
    // Переполненное хранилище не должно ломать ввод: черновик остается в памяти.
  }
}

/** Набранный, но не отправленный текст вкладки. */
export function composerDraft(tabId: string): string {
  return drafts[tabId] ?? "";
}

/** Пустой текст убирает запись, чтобы не копить ключи закрытых вкладок. */
export function setComposerDraft(tabId: string, text: string): void {
  if (text.length > 0) drafts[tabId] = text;
  else delete drafts[tabId];
  writeStoredDraft(tabId, text);
}

/** Есть ли что показывать на неактивной вкладке: пробелы черновиком не считаем. */
export function hasComposerDraft(tabId: string): boolean {
  return (drafts[tabId]?.trim().length ?? 0) > 0;
}

export function removeComposerDraft(tabId: string): void {
  delete drafts[tabId];
  writeStoredDraft(tabId, "");
}

/** Убирает черновики вкладок, которых больше нет в рабочем пространстве. */
export function pruneComposerDrafts(openTabIds: ReadonlySet<string>): void {
  for (const tabId of Object.keys(drafts)) {
    if (!openTabIds.has(tabId)) removeComposerDraft(tabId);
  }
}
