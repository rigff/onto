// Группировка ленты чата: цепочки вызовов инструментов и сворачиваемая
// активность агента (размышления и инструменты) между текстовыми ответами.

import type { DisplayMessage } from "../types";
import type { ActivityCollapseMode } from "./chat-activity";

export type ChatEntry =
  | { kind: "message"; key: string; message: DisplayMessage }
  | { kind: "toolGroup"; key: string; items: DisplayMessage[] }
  | { kind: "activityGroup"; key: string; items: DisplayMessage[] };

export interface BuildChatEntriesOptions {
  collapseMode: ActivityCollapseMode;
  /** Идет ли ход прямо сейчас: в режиме completed-turn его группы не сворачиваются. */
  liveTurn: boolean;
  /** Еще стримящийся блок размышлений: входит в хвост активности, чтобы
   *  свернутая группа учитывала его сразу, а не показывала отдельной строкой. */
  streamingThinking?: DisplayMessage | null;
}

function isActivity(message: DisplayMessage): boolean {
  return message.kind === "thinking" || message.kind === "tool_use" || message.kind === "tool_result";
}

function isTurnBoundary(message: DisplayMessage): boolean {
  return message.kind === "user";
}

/** Плоские записи без сворачивания: подряд идущие вызовы и результаты
 *  инструментов с 2+ вызовами склеиваются в одну карточку-цепочку. */
export function buildFlatEntries(items: DisplayMessage[]): ChatEntry[] {
  const result: ChatEntry[] = [];
  let chain: DisplayMessage[] = [];

  const flushChain = (): void => {
    if (chain.length === 0) return;
    const toolUses = chain.filter((item) => item.kind === "tool_use").length;
    if (toolUses >= 2) {
      result.push({ kind: "toolGroup", key: `group-${chain[0]?.id ?? ""}`, items: chain });
    } else {
      for (const message of chain) {
        result.push({ kind: "message", key: message.id, message });
      }
    }
    chain = [];
  };

  for (const message of items) {
    if (message.kind === "tool_use" || message.kind === "tool_result") {
      chain.push(message);
      continue;
    }
    flushChain();
    result.push({ kind: "message", key: message.id, message });
  }
  flushChain();
  return result;
}

function lastTurnBoundaryIndex(messages: DisplayMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message && isTurnBoundary(message)) return index;
  }
  return -1;
}

/**
 * Записи ленты: серия размышлений и инструментов, после которой идет другое
 * сообщение, сворачивается в activityGroup. В режиме except-tail хвост
 * текущей работы остается раскрытым, в completed-turn группы живого хода
 * не сворачиваются до его завершения, в always сворачивается все сразу.
 */
export function buildChatEntries(
  messages: DisplayMessage[],
  options: BuildChatEntriesOptions,
): ChatEntry[] {
  const allMessages = options.streamingThinking
    ? [...messages, options.streamingThinking]
    : messages;
  const result: ChatEntry[] = [];
  const currentTurnStart = options.liveTurn
    ? lastTurnBoundaryIndex(allMessages)
    : allMessages.length;
  let activity: DisplayMessage[] = [];
  let activityStart = 0;
  let activityOpen = false;

  const flushActivity = (closed: boolean): void => {
    if (!activityOpen) return;
    const items = activity;
    const start = activityStart;
    activity = [];
    activityOpen = false;
    // Сворачивать имеет смысл только то, где есть хотя бы два самостоятельных
    // элемента (результат инструмента идет довеском к своему вызову):
    // одиночный блок не должен требовать двух раскрытий подряд.
    const meaningfulCount = items.filter((item) => item.kind !== "tool_result").length;
    const inLiveTurn = start > currentTurnStart;
    const collapse =
      meaningfulCount >= 2 &&
      (options.collapseMode === "always" ||
        (closed && (options.collapseMode === "except-tail" || !inLiveTurn)));
    if (collapse) {
      result.push({ kind: "activityGroup", key: `activity-${items[0]?.id ?? ""}`, items });
      return;
    }
    for (const entry of buildFlatEntries(items)) {
      result.push(entry);
    }
  };

  for (let index = 0; index < allMessages.length; index++) {
    const message = allMessages[index];
    if (!message) continue;
    if (isActivity(message)) {
      if (!activityOpen) {
        activityStart = index;
        activityOpen = true;
      }
      activity.push(message);
      continue;
    }
    flushActivity(true);
    result.push({ kind: "message", key: message.id, message });
  }
  flushActivity(false);
  return result;
}
