import { ref } from "vue";

// Поиск по тексту ленты активной сессии: открыт ли он и что введено.
// Состояние общее для кнопки в шапке и панели поиска над лентой.
export const searchOpen = ref(false);
export const searchQuery = ref("");
/** Сколько совпадений сейчас подсвечено в отрисованной ленте. */
export const searchMatchCount = ref(0);
/** Подсветка по словам после перехода из поиска по истории: там совпадение
 *  ищется по всем словам запроса, а не по целой фразе. Действует, пока
 *  запрос в панели совпадает с тем, что пришел из истории. */
export const searchTokenHighlight = ref<{ query: string; tokens: string[] } | null>(null);

/** Просьба показать сообщение в окне ленты (переход из поиска по истории). */
export interface RevealRequest {
  tabId: string;
  messageId: string;
  nonce: number;
}
export const revealRequest = ref<RevealRequest | null>(null);

export function requestMessageReveal(tabId: string, messageId: string): void {
  revealRequest.value = { tabId, messageId, nonce: Date.now() };
}

/** Короткий текст в одну строку - пригодный запрос поиска. */
function normalizeSelection(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  return text.length > 0 && text.length <= 80 ? text : "";
}

/** Текст, выделенный в ленте мышью или клавиатурой: он станет запросом. */
export function selectedFeedText(): string {
  if (typeof window === "undefined") return "";
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
  const anchor = selection.getRangeAt(0).commonAncestorContainer;
  const element = anchor instanceof Element ? anchor : anchor.parentElement;
  if (!element?.closest(".message-column")) return "";
  return normalizeSelection(selection.toString());
}

export function openSearch(): void {
  searchOpen.value = true;
}

/** Закрытие убирает подсветку через очистку запроса; панель гаснет. */
export function closeSearch(): void {
  searchOpen.value = false;
  searchQuery.value = "";
  searchTokenHighlight.value = null;
}

/** Выделенный в ленте текст подставляется в запрос, если поле пустое. */
export function toggleSearch(selectedText = ""): void {
  if (searchOpen.value) {
    closeSearch();
    return;
  }
  const query = normalizeSelection(selectedText) || selectedFeedText();
  if (query && !searchQuery.value.trim()) searchQuery.value = query;
  openSearch();
}

/** Смена вкладки начинает поиск с чистого листа. */
export function resetSearch(): void {
  searchOpen.value = false;
  searchQuery.value = "";
  searchTokenHighlight.value = null;
}

/** Ctrl+F при уже открытой панели: фокус и выделение возвращаются в поле. */
export function focusSearchInput(): void {
  if (typeof document === "undefined") return;
  const input = document.querySelector<HTMLInputElement>(".search-input");
  input?.focus();
  input?.select();
}

// Шаги по совпадениям живут в ленте (useSessionSearch); модуль хранит
// ссылку на них, чтобы F3 работала и когда фокус вне поля поиска.
let searchNavigator: ((direction: 1 | -1) => void) | null = null;

/** Регистрирует шаг по совпадениям; возвращает отписку. */
export function setSearchNavigator(navigator: (direction: 1 | -1) => void): () => void {
  searchNavigator = navigator;
  return () => {
    if (searchNavigator === navigator) searchNavigator = null;
  };
}

/** F3 / Shift+F3: следующее или предыдущее совпадение из любого места. */
export function navigateSearch(direction: 1 | -1): void {
  searchNavigator?.(direction);
}
