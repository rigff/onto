// Позиция чтения ленты по вкладке: возврат на вкладку открывает ленту там,
// где пользователь остановился, а не у самого низа. Хранилище браузера
// переживает перезагрузку окна, поэтому место чтения не теряется и после нее.

import { uiZoom } from "./ui-zoom";

export interface ChatScrollPosition {
  anchorId: string;
  /** Смещение верха якоря относительно верха ленты в момент запоминания. */
  anchorOffset: number;
  atBottom: boolean;
  messageCount: number;
  /** Индекс сообщения-якоря: после перезагрузки id истории другие, а порядок тот же. */
  messageIndex?: number;
}

const STORAGE_PREFIX = "onto.chat-scroll:";

function parseStoredPosition(raw: string | null): ChatScrollPosition | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Partial<ChatScrollPosition>;
    if (typeof candidate.anchorId !== "string" || !candidate.anchorId) return null;
    if (typeof candidate.anchorOffset !== "number" || !Number.isFinite(candidate.anchorOffset)) return null;
    if (typeof candidate.atBottom !== "boolean") return null;
    const count = candidate.messageCount;
    if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return null;
    const index = candidate.messageIndex;
    const messageIndex = typeof index === "number" && Number.isFinite(index) && index >= 0 ? Math.trunc(index) : undefined;
    return {
      anchorId: candidate.anchorId,
      anchorOffset: candidate.anchorOffset,
      atBottom: candidate.atBottom,
      messageCount: count,
      ...(messageIndex !== undefined ? { messageIndex } : {}),
    };
  } catch {
    return null;
  }
}

function loadStoredPositions(): Map<string, ChatScrollPosition> {
  const loaded = new Map<string, ChatScrollPosition>();
  if (typeof localStorage === "undefined") return loaded;
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const position = parseStoredPosition(localStorage.getItem(key));
      if (position) loaded.set(key.slice(STORAGE_PREFIX.length), position);
    }
  } catch {
    // Хранилище недоступно: позиции проживут до перезапуска.
  }
  return loaded;
}

const positions = loadStoredPositions();

export function rememberChatScroll(tabId: string, position: ChatScrollPosition): void {
  positions.set(tabId, position);
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_PREFIX + tabId, JSON.stringify(position));
  } catch {
    // Переполненное хранилище не критично: позиция проживет до перезапуска.
  }
}

export function chatScrollPosition(tabId: string): ChatScrollPosition | null {
  return positions.get(tabId) ?? null;
}

export function forgetChatScroll(tabId: string): void {
  positions.delete(tabId);
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_PREFIX + tabId);
  } catch {
    // Недоступное хранилище: запись уберется при следующей чистке.
  }
}

/** Убирает позиции вкладок, которых больше нет в рабочем пространстве. */
export function pruneChatScrollPositions(openTabIds: ReadonlySet<string>): void {
  for (const tabId of [...positions.keys()]) {
    if (!openTabIds.has(tabId)) forgetChatScroll(tabId);
  }
  if (typeof localStorage === "undefined") return;
  try {
    const stale: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(STORAGE_PREFIX) && !openTabIds.has(key.slice(STORAGE_PREFIX.length))) stale.push(key);
    }
    for (const key of stale) localStorage.removeItem(key);
  } catch {
    // Недоступное хранилище: чистить нечего.
  }
}

/** Верхний видимый якорь ленты: первый элемент сообщения, попавший в кадр. */
export function captureChatScrollPosition(
  listElement: HTMLElement,
  messages: readonly { id: string }[],
  atBottom: boolean,
): ChatScrollPosition | null {
  const listTop = listElement.getBoundingClientRect().top;
  const zoom = uiZoom();
  const anchors = listElement.querySelectorAll<HTMLElement>(".message-column > [id^='chat-msg-']");
  for (const anchor of anchors) {
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom <= listTop + 1) continue;
    const messageId = anchor.id.slice("chat-msg-".length);
    const messageIndex = messages.findIndex((message) => message.id === messageId);
    return {
      anchorId: anchor.id,
      anchorOffset: (rect.top - listTop) / zoom,
      atBottom,
      messageCount: messages.length,
      ...(messageIndex >= 0 ? { messageIndex } : {}),
    };
  }
  return null;
}
