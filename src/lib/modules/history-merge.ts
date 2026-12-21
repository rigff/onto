// Склейка истории с диска и живых сообщений, пришедших во время ее чтения:
// вкладка на другом устройстве могла подписаться на события раньше, чем
// завершился запрос истории, и живые сообщения нельзя затирать снимком.

import type { DisplayMessage } from "../types";

/** Ключ сопоставления живого сообщения со строкой истории: id у них могут
 *  различаться, а содержимое и toolUseId совпадают. */
function mergeKey(message: DisplayMessage): string {
  if (message.kind === "tool_use" || message.kind === "tool_result") {
    return `${message.kind}:${message.toolUseId ?? message.text}`;
  }
  if (message.kind === "user") {
    return `user:${JSON.stringify([message.text, message.images ?? []])}`;
  }
  return `${message.kind}:${message.text}`;
}

/** История плюс живые сообщения без дублей: живое сообщение, уже попавшее
 *  в снимок с диска, второй раз не добавляется, но его метка устройства
 *  переносится на запись истории. */
export function mergeHistoryAndLive(
  history: DisplayMessage[],
  live: DisplayMessage[],
): DisplayMessage[] {
  if (live.length === 0) return history;
  const remaining = new Map<string, number[]>();
  history.forEach((message, index) => {
    const key = mergeKey(message);
    const indexes = remaining.get(key) ?? [];
    indexes.push(index);
    remaining.set(key, indexes);
  });
  const merged = [...history];
  for (const message of live) {
    const indexes = remaining.get(mergeKey(message));
    const index = indexes?.pop();
    if (index !== undefined) {
      const existing = merged[index];
      if (existing && message.origin && !existing.origin) existing.origin = message.origin;
      continue;
    }
    merged.push(message);
  }
  return merged;
}
