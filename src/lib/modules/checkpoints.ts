// Точки отката на границе хода: снимок до отправки сообщения, снимок после
// конца хода и привязка снимков к сообщениям ленты после перезагрузки.
// Сбой снимка не ломает работу с сессией: у сообщения просто не будет отката.

import { createCheckpoint, listCheckpoints, type CheckpointInfo } from "../api/checkpoints";
import type { DisplayMessage, SessionTab } from "../types";
import { matchCheckpointsToMessages } from "./checkpoint-format";

interface ActiveTurn {
  turnId: string;
  cwd: string;
}

/** Ход, который сейчас идет по вкладке: к его концу снимем снимок "после". */
const activeTurns = new Map<string, ActiveTurn>();

/** Идущие привязки снимка: параллельные вызовы для одного сообщения
 *  (эхо из очереди и склейка пачки) не создают два одинаковых снимка. */
const pendingAttachments = new Map<string, Promise<void>>();

/** Дольше этого отправку сообщения снимок не задерживает. */
const CHECKPOINT_WAIT_MS = 3000;

/** Идет ли ход, за началом которого уже следит точка отката вкладки. */
export function hasActiveTurn(tabId: string): boolean {
  return activeTurns.has(tabId);
}

/** Активный ход переезжает на новое сообщение сразу, до ожидания снимка:
 *  при склейке пачки побеждает последний вызов (общий пузырь). */
function markActiveTurn(tab: SessionTab, messageId: string): void {
  activeTurns.set(tab.id, { turnId: messageId, cwd: tab.cwd });
}

/**
 * Снимок до хода: вызывается в начале хода (перед отправкой сообщения или
 * на границе, когда CLI дошел до сообщения из очереди), чтобы в снимок не
 * попали правки самого хода.
 */
export async function captureTurnStartCheckpoint(
  tab: SessionTab,
  messageId: string,
): Promise<void> {
  markActiveTurn(tab, messageId);
  const creation = createCheckpoint(tab.cwd, "pre", tab.id, messageId);
  let timer: number | undefined;
  const waitLimit = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), CHECKPOINT_WAIT_MS);
  });
  try {
    const info = await Promise.race([creation, waitLimit]);
    if (!info) {
      // Большая папка может сниматься дольше: сообщение не ждет, а точка
      // отката привяжется к сообщению, когда снимок доделается.
      void creation
        .then((late) => {
          if (late) bindCheckpoint(tab, messageId, late.id);
        })
        .catch((error: unknown) => console.warn("[onto] Снимок не создался:", error));
      return;
    }
    bindCheckpoint(tab, messageId, info.id);
  } catch (error) {
    console.warn("[onto] Не удалось сохранить точку отката:", error);
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Привязывает точку отката к сообщению, которое начинает ход (из очереди,
 * с другого устройства или после склейки пачки): снимок этого хода уже мог
 * создать отправитель.
 */
export function attachTurnCheckpoint(tab: SessionTab, messageId: string): Promise<void> {
  const key = `${tab.id} ${messageId}`;
  const running = pendingAttachments.get(key);
  if (running) return running;
  const task = runAttachTurnCheckpoint(tab, messageId).finally(() => {
    if (pendingAttachments.get(key) === task) pendingAttachments.delete(key);
  });
  pendingAttachments.set(key, task);
  return task;
}

async function runAttachTurnCheckpoint(tab: SessionTab, messageId: string): Promise<void> {
  markActiveTurn(tab, messageId);
  try {
    const existing = await findCheckpoint(tab, messageId, "pre");
    if (existing) {
      bindCheckpoint(tab, messageId, existing.id);
      return;
    }
    await captureTurnStartCheckpoint(tab, messageId);
  } catch (error) {
    console.warn("[onto] Не удалось привязать точку отката:", error);
  }
}

/** Конец хода: снимок "после", по нему при откате видны поздние правки. */
export function captureTurnEndCheckpoint(tab: SessionTab): void {
  const active = activeTurns.get(tab.id);
  if (!active) return;
  activeTurns.delete(tab.id);
  void saveTurnEndCheckpoint(tab, active);
}

async function saveTurnEndCheckpoint(tab: SessionTab, active: ActiveTurn): Promise<void> {
  try {
    // Событие конца хода приходит на все устройства сессии: снимок делает
    // только первое, остальные видят уже готовый.
    const existing = await findCheckpoint(tab, active.turnId, "post");
    if (existing) {
      bindPostCheckpoint(tab, active.turnId, existing);
      return;
    }
    const info = await createCheckpoint(active.cwd, "post", tab.id, active.turnId);
    bindPostCheckpoint(tab, active.turnId, info);
  } catch (error) {
    console.warn("[onto] Не удалось сохранить снимок после хода:", error);
  }
}

/** Снимок после хода: по нему ревью хода показывает ровно его изменения. */
function bindPostCheckpoint(tab: SessionTab, messageId: string, checkpoint: CheckpointInfo): void {
  applyPostCheckpoint(tab.messages.find((item) => item.id === messageId), checkpoint);
}

function applyPostCheckpoint(message: DisplayMessage | undefined, checkpoint: CheckpointInfo): void {
  if (!message) return;
  message.checkpointPostId = checkpoint.id;
  if (typeof checkpoint.changedFiles === "number") {
    message.checkpointChanged = checkpoint.changedFiles > 0;
  }
}

/** После загрузки истории: снимки прошлых ходов снова находят свои сообщения. */
export async function linkSessionCheckpoints(tab: SessionTab): Promise<void> {
  try {
    const items = await listCheckpoints(tab.cwd, tab.id);
    if (items.length === 0) return;
    const matches = matchCheckpointsToMessages(items, tab.messages);
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const [messageId, match] of matches) {
      const message = tab.messages.find((item) => item.id === messageId);
      if (!message) continue;
      if (match.checkpointId && !message.checkpointId) message.checkpointId = match.checkpointId;
      if (match.checkpointPostId && !message.checkpointPostId) {
        message.checkpointPostId = match.checkpointPostId;
      }
    }
    // Уже привязанные снимки "после" тоже дают признак "ход ничего не менял".
    for (const message of tab.messages) {
      const post = message.checkpointPostId ? byId.get(message.checkpointPostId) : undefined;
      if (post) applyPostCheckpoint(message, post);
    }
  } catch (error) {
    console.warn("[onto] Не удалось загрузить точки отката:", error);
  }
}

async function findCheckpoint(
  tab: SessionTab,
  turnId: string,
  kind: CheckpointInfo["kind"],
): Promise<CheckpointInfo | null> {
  const items = await listCheckpoints(tab.cwd, tab.id);
  return items.find((item) => item.kind === kind && item.turnId === turnId) ?? null;
}

function bindCheckpoint(tab: SessionTab, messageId: string, checkpointId: string): void {
  const message = tab.messages.find((item) => item.id === messageId);
  if (message) message.checkpointId = checkpointId;
}
