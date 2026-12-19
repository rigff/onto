// Разбор markdown для чата: marked + DOMPurify с небольшим LRU-кэшем.
// Переключение вкладок и повторный монтаж ленты не пересобирают одни и те же
// сообщения заново; стримящийся текст идет мимо кэша (он каждый раз новый).

import DOMPurify from "dompurify";
import { marked } from "marked";

const CACHE_LIMIT = 100;
const CACHE_MAX_TEXT_CHARS = 50_000;

const cache = new Map<string, string>();

/** Markdown в безопасный HTML; результат кэшируется по исходному тексту. */
export function renderMarkdown(text: string): string {
  if (text.length > CACHE_MAX_TEXT_CHARS) return renderFresh(text);
  const cached = cache.get(text);
  if (cached !== undefined) {
    // LRU: свежий вход переставляем в конец очереди.
    cache.delete(text);
    cache.set(text, cached);
    return cached;
  }
  const html = renderFresh(text);
  cache.set(text, html);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return html;
}

/** Разбор без кэша: для стрима, где текст меняется на каждой дельте. */
export function renderMarkdownFresh(text: string): string {
  return renderFresh(text);
}

function renderFresh(text: string): string {
  return DOMPurify.sanitize(marked.parse(text) as string);
}
