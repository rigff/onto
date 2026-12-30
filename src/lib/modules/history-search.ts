// Поиск по всей истории сессий (B6): состояние диалога и переход к найденному
// сообщению - открывает сессию, догружает ранние страницы, раскрывает окно
// ленты на нужном сообщении и включает подсветку поиска.

import { nextTick, ref } from "vue";

import type { HistorySearchHit } from "../api/search";
import { queryTokens } from "./history-search-format";
import { activateTab, loadEarlierHistory, openSession, tabs } from "./session-manager";
import {
  openSearch,
  requestMessageReveal,
  searchQuery,
  searchTokenHighlight,
} from "./session-search";
import type { DisplayMessage } from "../types";

export const historySearchOpen = ref(false);
/** Растет при каждом открытии: диалог перефокусирует поле ввода. */
export const historySearchFocusTick = ref(0);

export function openHistorySearch(): void {
  historySearchOpen.value = true;
  historySearchFocusTick.value += 1;
}

export function closeHistorySearch(): void {
  historySearchOpen.value = false;
}

const REVEAL_PAGE_LIMIT = 60;

function messageMatchesHit(message: DisplayMessage, hit: HistorySearchHit, tokens: string[]): boolean {
  const expectedKind = hit.role === "user" ? "user" : "assistant";
  if (message.kind !== expectedKind) return false;
  const lower = message.text.toLowerCase();
  if (!tokens.every((token) => lower.includes(token))) return false;
  if (hit.timestampMs && message.timestampMs) {
    return Math.abs(message.timestampMs - hit.timestampMs) <= 5000;
  }
  return true;
}

/** Открывает сессию на найденном сообщении с подсветкой фразы в ленте. */
export async function openHistoryHit(hit: HistorySearchHit, query: string): Promise<void> {
  const existing = tabs.find((tab) => tab.id === hit.sessionId);
  if (existing) {
    activateTab(existing.id);
  } else {
    await openSession({
      id: hit.sessionId,
      cwd: hit.cwd,
      title: hit.title,
      lastUpdatedMs: hit.timestampMs ?? Date.now(),
    });
  }
  await nextTick();
  // SessionView сбрасывает поиск при смене вкладки: запрос ставим после переключения.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const tokens = queryTokens(query);
  searchQuery.value = query;
  // История ищет по всем словам запроса: подсвечиваем их же, а не фразу целиком.
  searchTokenHighlight.value = tokens.length > 1 ? { query: query.trim(), tokens } : null;
  openSearch();
  for (let attempt = 0; attempt < REVEAL_PAGE_LIMIT; attempt++) {
    const tab = tabs.find((candidate) => candidate.id === hit.sessionId);
    if (!tab) return;
    const target = tab.messages.find((message) => messageMatchesHit(message, hit, tokens));
    if (target) {
      requestMessageReveal(tab.id, target.id);
      return;
    }
    if (tab.historyOffset === null || tab.historyOffset === undefined) return;
    const loaded = await loadEarlierHistory(tab);
    if (loaded === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
