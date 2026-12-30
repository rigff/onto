// Пуши на телефон (B4): ведущее окно следит за inbox внимания и шлет новую
// запись на настроенный ntfy. Веб-клиенты не шлют, чтобы пуш не продублировался;
// выключенные пуши и отключенные виды событий отсекает бэкенд.

import { watch, type WatchStopHandle } from "vue";

import { sendPushEvent } from "../api/push";
import { isTauri } from "../api/transport";
import { collectAttentionItems } from "./attention-inbox";
import { autonomyStates } from "./autonomy";
import { pushEventForItem } from "./push-events";
import { tabs } from "./session-manager";

/** Уже разосланные записи inbox: переживают перезапуск окна, иначе при
 *  каждом старте приложения повторно улетал бы пуш о прошлой смене. */
const NOTIFIED_KEY = "onto.push-notified";
const NOTIFIED_LIMIT = 200;

let stopWatcher: WatchStopHandle | null = null;
let notifiedIds = new Set<string>();

function loadNotified(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

function saveNotified(): void {
  try {
    const ids = [...notifiedIds].slice(-NOTIFIED_LIMIT);
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(ids));
  } catch {
    // Переполнение хранилища не критично: в худшем случае пуш повторится.
  }
}

export function startPushNotifications(): void {
  if (stopWatcher || !isTauri()) return;
  notifiedIds = loadNotified();
  stopWatcher = watch(
    () => collectAttentionItems(tabs, autonomyStates),
    (items) => {
      const currentIds = new Set(items.map((item) => item.id));
      // Запись ушла из inbox (ответили, продолжили смену) - если появится
      // снова, это уже новое событие.
      for (const id of [...notifiedIds]) {
        if (!currentIds.has(id)) notifiedIds.delete(id);
      }
      for (const item of items) {
        if (notifiedIds.has(item.id)) continue;
        notifiedIds.add(item.id);
        void sendPushEvent(pushEventForItem(item)).catch((error: unknown) => {
          console.warn("[onto] Пуш не отправлен:", error);
        });
      }
      saveNotified();
    },
    { immediate: true },
  );
}

export function stopPushNotifications(): void {
  stopWatcher?.();
  stopWatcher = null;
  notifiedIds = new Set();
}
