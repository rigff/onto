// Подсветка поиска через CSS Custom Highlight API: разметка сообщений не
// меняется, подсвечиваются реальные слова в отрисованном тексте ленты.

export const SEARCH_HIGHLIGHT_ALL = "onto-search-hit";
export const SEARCH_HIGHLIGHT_CURRENT = "onto-search-current";

function highlightRegistry(): HighlightRegistry | null {
  if (typeof CSS === "undefined") return null;
  return (CSS.highlights as HighlightRegistry | undefined) ?? null;
}

/** Диапазоны всех вхождений запроса в текстовые узлы контейнера (без учета регистра). */
export function findTextRanges(container: HTMLElement, query: string, limit: number): Range[] {
  const needle = query.trim().toLowerCase();
  const length = query.trim().length;
  if (needle.length === 0) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && ranges.length < limit) {
    const node = walker.currentNode as Text;
    const text = node.data.toLowerCase();
    let found = text.indexOf(needle);
    while (found >= 0 && ranges.length < limit) {
      const range = document.createRange();
      range.setStart(node, found);
      range.setEnd(node, found + length);
      ranges.push(range);
      found = text.indexOf(needle, found + length);
    }
  }
  return ranges;
}

/**
 * Диапазоны вхождений любого из слов запроса: переход из поиска по истории
 * находит сообщение по всем словам, поэтому и подсветка должна идти по ним,
 * а не по целой фразе.
 */
export function findTokenRanges(container: HTMLElement, tokens: string[], limit: number): Range[] {
  const needles = tokens
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);
  if (needles.length === 0) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && ranges.length < limit) {
    const node = walker.currentNode as Text;
    const text = node.data.toLowerCase();
    const found: Array<[number, number]> = [];
    for (const needle of needles) {
      let index = text.indexOf(needle);
      while (index >= 0) {
        found.push([index, index + needle.length]);
        index = text.indexOf(needle, index + needle.length);
      }
    }
    found.sort((left, right) => left[0] - right[0] || right[1] - left[1]);
    let coveredTo = -1;
    for (const [start, end] of found) {
      if (ranges.length >= limit) break;
      if (start < coveredTo) continue;
      coveredTo = end;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Регистрирует все совпадения и текущее; без совпадений снимает подсветку. */
export function applySearchHighlights(ranges: Range[], currentIndex: number): void {
  const highlights = highlightRegistry();
  if (!highlights) return;
  if (ranges.length === 0) {
    clearSearchHighlights();
    return;
  }
  const all = new Highlight();
  for (const range of ranges) all.add(range);
  highlights.set(SEARCH_HIGHLIGHT_ALL, all);
  const current = ranges[currentIndex];
  if (!current) {
    highlights.delete(SEARCH_HIGHLIGHT_CURRENT);
    return;
  }
  const one = new Highlight();
  one.add(current);
  highlights.set(SEARCH_HIGHLIGHT_CURRENT, one);
}

export function clearSearchHighlights(): void {
  const highlights = highlightRegistry();
  highlights?.delete(SEARCH_HIGHLIGHT_ALL);
  highlights?.delete(SEARCH_HIGHLIGHT_CURRENT);
}
