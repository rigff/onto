// Чистая логика точек отката: подписи, время снимка, сопоставление снимков
// с сообщениями ленты после перезагрузки истории. Без DOM и Vue.

import type { CheckpointInfo, CheckpointKind, RestoreAction, RestoreOutcome } from "../api/checkpoints";
import type { DisplayMessage } from "../types";
import { plural } from "./activity-summary";
import { formatClock } from "./timestamps";

/** Окно, в котором время снимка считается временем своего сообщения. */
const MATCH_WINDOW_MS = 20_000;

export function checkpointKindLabel(kind: CheckpointKind): string {
  switch (kind) {
    case "pre":
      return "до хода";
    case "post":
      return "после хода";
    case "auto":
      return "перед откатом";
  }
}

export function checkpointFilesLabel(count: number): string {
  return `${count} ${plural(count, "файл", "файла", "файлов")}`;
}

/** Время снимка: сегодня - часы и минуты, в другой день - день и время. */
export function formatCheckpointTime(createdAtMs: number, nowMs = Date.now()): string {
  const date = new Date(createdAtMs);
  const now = new Date(nowMs);
  const clock = formatClock(createdAtMs);
  if (date.toDateString() === now.toDateString()) return clock;
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}.${month} ${clock}`;
}

export function restoreActionLabel(action: RestoreAction): string {
  return action === "remove" ? "удалится" : "вернется";
}

/** Итог отката одной строкой для уведомления в ленте. */
export function describeRestoreOutcome(outcome: RestoreOutcome, checkpointTime: string): string {
  const parts: string[] = [];
  if (outcome.restored > 0) {
    parts.push(`возвращено ${outcome.restored} ${plural(outcome.restored, "файл", "файла", "файлов")}`);
  }
  if (outcome.removed > 0) {
    parts.push(`удалено ${outcome.removed} ${plural(outcome.removed, "файл", "файла", "файлов")}`);
  }
  const summary = parts.length > 0 ? parts.join(", ") : "файлы не изменились";
  return `Файлы откачены к состоянию на ${checkpointTime}: ${summary}. Вернуть откат можно в списке точек отката.`;
}

/** Привязка снимков к одному сообщению: до хода и после хода. */
export interface MessageCheckpointMatch {
  checkpointId?: string;
  checkpointPostId?: string;
}

/**
 * Сопоставляет снимки с пользовательскими сообщениями истории.
 * Главный путь - uuid сообщения из транскрипта совпадает с turnId снимка
 * (и для "до хода", и для "после хода"). Сообщения без uuid (старые записи)
 * и снимки без пары запасным путем привязываются "до хода" к ближайшему
 * по времени сообщению.
 */
export function matchCheckpointsToMessages(
  checkpoints: CheckpointInfo[],
  messages: DisplayMessage[],
): Map<string, MessageCheckpointMatch> {
  const matches = new Map<string, MessageCheckpointMatch>();
  const usedCheckpoints = new Set<string>();
  for (const message of messages) {
    if (message.checkpointId) usedCheckpoints.add(message.checkpointId);
    if (message.checkpointPostId) usedCheckpoints.add(message.checkpointPostId);
  }
  const users = messages.filter((message) => message.kind === "user");
  const userById = new Map(users.map((message) => [message.id, message]));
  const patch = (messageId: string, field: keyof MessageCheckpointMatch, id: string): void => {
    const current = matches.get(messageId) ?? {};
    current[field] = id;
    matches.set(messageId, current);
  };
  for (const checkpoint of checkpoints) {
    if (usedCheckpoints.has(checkpoint.id)) continue;
    const message = userById.get(checkpoint.turnId);
    if (!message) continue;
    if (checkpoint.kind === "pre" && !message.checkpointId && !matches.get(message.id)?.checkpointId) {
      patch(message.id, "checkpointId", checkpoint.id);
      usedCheckpoints.add(checkpoint.id);
    } else if (
      checkpoint.kind === "post" &&
      !message.checkpointPostId &&
      !matches.get(message.id)?.checkpointPostId
    ) {
      patch(message.id, "checkpointPostId", checkpoint.id);
      usedCheckpoints.add(checkpoint.id);
    }
  }
  const candidates = users.filter(
    (message): message is DisplayMessage & { timestampMs: number } =>
      typeof message.timestampMs === "number" &&
      !message.checkpointId &&
      !matches.get(message.id)?.checkpointId,
  );
  const pairs: Array<{ messageId: string; checkpointId: string; distance: number }> = [];
  for (const checkpoint of checkpoints) {
    if (checkpoint.kind !== "pre" || usedCheckpoints.has(checkpoint.id)) continue;
    for (const message of candidates) {
      const distance = Math.abs(message.timestampMs - checkpoint.createdAtMs);
      if (distance <= MATCH_WINDOW_MS) {
        pairs.push({ messageId: message.id, checkpointId: checkpoint.id, distance });
      }
    }
  }
  pairs.sort((left, right) => left.distance - right.distance);
  const usedMessages = new Set<string>();
  for (const pair of pairs) {
    if (usedMessages.has(pair.messageId) || usedCheckpoints.has(pair.checkpointId)) continue;
    usedMessages.add(pair.messageId);
    usedCheckpoints.add(pair.checkpointId);
    patch(pair.messageId, "checkpointId", pair.checkpointId);
  }
  return matches;
}
