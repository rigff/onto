import { computed, nextTick, ref, shallowRef, watch, type ComputedRef, type Ref } from "vue";

import {
  applySearchHighlights,
  clearSearchHighlights,
  findTextRanges,
  findTokenRanges,
} from "../modules/search-highlights";
import { registerOverlay } from "../modules/overlay-stack";
import { uiZoom } from "../modules/ui-zoom";
import {
  closeSearch,
  searchMatchCount,
  searchOpen,
  searchQuery,
  searchTokenHighlight,
  setSearchNavigator,
} from "../modules/session-search";

const SEARCH_HIT_LIMIT = 500;
const SEARCH_INPUT_DELAY_MS = 120;

export interface SessionSearchState {
  matches: ComputedRef<number>;
  current: Ref<number>;
  /** Пересобрать совпадения, если поиск открыт (лента дорисовала сообщения). */
  refresh: () => void;
  navigate: (direction: 1 | -1) => void;
  dispose: () => void;
}

/** Поиск по отрисованной ленте: совпадения, подсветка и переходы между ними. */
export function useSessionSearch(options: {
  listElement: Ref<HTMLElement | null>;
  onNavigate: () => void;
}): SessionSearchState {
  const ranges = shallowRef<Range[]>([]);
  const current = ref(0);
  const matches = computed(() => ranges.value.length);
  let collectTimer: number | undefined;
  let scrollPending = false;
  let disposeSearchOverlay: (() => void) | null = null;

  function scrollToCurrent(): void {
    const range = ranges.value[current.value];
    const list = options.listElement.value;
    if (!range || !list) return;
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    options.onNavigate();
    const listRect = list.getBoundingClientRect();
    const zoom = uiZoom();
    const top =
      list.scrollTop +
      (rect.top - listRect.top) / zoom -
      list.clientHeight / 2 +
      rect.height / (2 * zoom);
    list.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }

  function collect(): void {
    window.clearTimeout(collectTimer);
    collectTimer = undefined;
    const container = options.listElement.value?.querySelector<HTMLElement>(".message-column");
    if (!searchOpen.value || searchQuery.value.trim().length === 0 || !container) {
      ranges.value = [];
      current.value = 0;
      scrollPending = false;
      searchMatchCount.value = 0;
      clearSearchHighlights();
      return;
    }
    // Переход из поиска по истории ищет по всем словам запроса: и подсветка
    // тогда идет по словам, пока запрос в панели не изменили.
    const tokenHighlight = searchTokenHighlight.value;
    const tokens =
      tokenHighlight && tokenHighlight.query === searchQuery.value.trim()
        ? tokenHighlight.tokens
        : [];
    const found =
      tokens.length > 1
        ? findTokenRanges(container, tokens, SEARCH_HIT_LIMIT)
        : findTextRanges(container, searchQuery.value, SEARCH_HIT_LIMIT);
    ranges.value = found;
    searchMatchCount.value = found.length;
    if (current.value >= found.length) current.value = 0;
    applySearchHighlights(found, current.value);
    if (scrollPending && found.length > 0) scrollToCurrent();
    scrollPending = false;
  }

  function schedule(scrollToFirst = false): void {
    if (scrollToFirst) scrollPending = true;
    window.clearTimeout(collectTimer);
    collectTimer = window.setTimeout(collect, SEARCH_INPUT_DELAY_MS);
  }

  function refresh(): void {
    if (searchOpen.value) schedule();
  }

  function navigate(direction: 1 | -1): void {
    // Запрос мог измениться только что: не шагаем по устаревшим совпадениям.
    if (collectTimer !== undefined || ranges.value.length === 0) collect();
    const total = ranges.value.length;
    if (total === 0) return;
    current.value = (current.value + direction + total) % total;
    applySearchHighlights(ranges.value, current.value);
    scrollToCurrent();
  }

  watch(searchQuery, () => {
    current.value = 0;
    if (!searchOpen.value) return;
    schedule(true);
  });

  watch(
    searchOpen,
    async (open) => {
      window.clearTimeout(collectTimer);
      disposeSearchOverlay?.();
      disposeSearchOverlay = null;
      // Открытый поиск - верхний слой: Esc из любого места закрывает его,
      // а не прерывает идущий ход.
      if (open) disposeSearchOverlay = registerOverlay(closeSearch);
      if (!open) {
        collect();
        return;
      }
      await nextTick();
      collect();
    },
    { immediate: true },
  );

  function dispose(): void {
    window.clearTimeout(collectTimer);
    disposeSearchOverlay?.();
    disposeSearchOverlay = null;
    disposeSearchNavigator();
    searchMatchCount.value = 0;
    clearSearchHighlights();
  }

  const disposeSearchNavigator = setSearchNavigator(navigate);

  return { matches, current, refresh, navigate, dispose };
}
