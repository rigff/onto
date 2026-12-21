// Настройки блока файлов под ответами агента: показывать ли его целиком
// (тумблер в настройках) и вид/источник внутри самого блока.

import { ref } from "vue";

export type MessageFilesSource = "all" | "tools" | "mentions";
export type MessageFilesView = "tiles" | "list";

const SHOW_STORAGE_KEY = "onto.message-files-show";
const SOURCE_STORAGE_KEY = "onto.message-files-source";
const VIEW_STORAGE_KEY = "onto.message-files-view";
const SOURCES: readonly MessageFilesSource[] = ["all", "tools", "mentions"];
const VIEWS: readonly MessageFilesView[] = ["tiles", "list"];

function loadShow(): boolean {
  try {
    return localStorage.getItem(SHOW_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

function loadChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return allowed.includes(stored as T) ? (stored as T) : fallback;
  } catch {
    return fallback;
  }
}

function persistKey(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Переполнение хранилища не критично: настройка проживет до перезапуска.
  }
}

/** Показывать ли список файлов под ответами; по умолчанию включен. */
export const showMessageFiles = ref(loadShow());

/** Фильтр источника внутри блока: оба, только Tool Use или только текст. */
export const messageFilesSource = ref<MessageFilesSource>(
  loadChoice(SOURCE_STORAGE_KEY, SOURCES, "all"),
);

/** Вид списка внутри блока: плитка карточками или компактный список. */
export const messageFilesView = ref<MessageFilesView>(
  loadChoice(VIEW_STORAGE_KEY, VIEWS, "tiles"),
);

export function setShowMessageFiles(value: boolean): void {
  showMessageFiles.value = value;
  persistKey(SHOW_STORAGE_KEY, value ? "on" : "off");
}

export function setMessageFilesSource(source: MessageFilesSource): void {
  messageFilesSource.value = source;
  persistKey(SOURCE_STORAGE_KEY, source);
}

export function setMessageFilesView(view: MessageFilesView): void {
  messageFilesView.value = view;
  persistKey(VIEW_STORAGE_KEY, view);
}
