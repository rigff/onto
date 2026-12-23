// Разбор markdown для чата: marked + highlight.js + DOMPurify с LRU-кэшем.
// Переключение вкладок и повторный монтаж ленты не пересобирают одни и те же
// сообщения заново; стримящийся текст идет мимо кэша (он каждый раз новый).

import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { marked, type Tokens } from "marked";

const CACHE_LIMIT = 256;
const CACHE_MAX_TEXT_CHARS = 50_000;
// Бюджет памяти кэша HTML: сотни больших ответов не должны оседать в heap
// на весь долгий аптайм окна.
const CACHE_MAX_HTML_CHARS = 2_000_000;
// Огромные куски кода не подсвечиваем: разбор на главном потоке того не стоит.
const MAX_HIGHLIGHT_CHARS = 20_000;
const AUTO_HIGHLIGHT_MAX_CHARS = 4_000;
const AUTO_LANGUAGES = [
  "javascript",
  "typescript",
  "python",
  "bash",
  "json",
  "xml",
  "css",
  "sql",
  "yaml",
];

const REGISTERED_LANGUAGES = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  lua,
  makefile,
  markdown,
  php,
  powershell,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};
for (const [name, language] of Object.entries(REGISTERED_LANGUAGES)) {
  hljs.registerLanguage(name, language);
}

const LANGUAGE_ALIASES: Record<string, string> = {
  html: "xml",
  htm: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  console: "bash",
  shellsession: "bash",
  pwsh: "powershell",
  jsonc: "json",
  json5: "json",
  toml: "ini",
  yml: "yaml",
  text: "",
  plaintext: "",
  plain: "",
  txt: "",
  output: "",
  log: "",
};

function resolveLanguage(raw: string): string | null {
  const alias = LANGUAGE_ALIASES[raw];
  const candidate = alias === undefined ? raw : alias;
  if (!candidate) return null;
  return hljs.getLanguage(candidate) ? candidate : null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderCodeBlock(token: Tokens.Code): string {
  const rawLang = (token.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const language = resolveLanguage(rawLang);
  const code = token.text;
  let highlighted: string;
  if (language && code.length <= MAX_HIGHLIGHT_CHARS) {
    try {
      highlighted = hljs.highlight(code, { language, ignoreIllegals: true }).value;
    } catch {
      highlighted = escapeHtml(code);
    }
  } else if (!rawLang && code.length <= AUTO_HIGHLIGHT_MAX_CHARS) {
    try {
      highlighted = hljs.highlightAuto(code, AUTO_LANGUAGES).value;
    } catch {
      highlighted = escapeHtml(code);
    }
  } else {
    highlighted = escapeHtml(code);
  }
  const languageName = language ?? rawLang.replace(/[^a-z0-9_+#.-]/g, "");
  const languageClass = languageName ? ` language-${languageName}` : "";
  return `<pre><code class="hljs${languageClass}">${highlighted}</code></pre>\n`;
}

marked.use({
  renderer: {
    code(token: Tokens.Code): string {
      return renderCodeBlock(token);
    },
  },
});

const cache = new Map<string, string>();
let cacheHtmlChars = 0;

function trimCache(): void {
  while (cache.size > CACHE_LIMIT || cacheHtmlChars > CACHE_MAX_HTML_CHARS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) return;
    cacheHtmlChars -= cache.get(oldest)?.length ?? 0;
    cache.delete(oldest);
  }
}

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
  cacheHtmlChars += html.length;
  trimCache();
  return html;
}

/** Разбор без кэша: для стрима, где текст меняется на каждой дельте. */
export function renderMarkdownFresh(text: string): string {
  return renderFresh(text);
}

export interface StreamingMarkdownBlock {
  key: number;
  html: string;
}

/**
 * Стримящийся markdown по блокам: закрытые блоки уже не изменятся, их HTML
 * берется из кэша, а заново разбирается только последний (недописанный).
 * На каждом тике стрима перерисовывается хвост сообщения, а не все оно.
 * Лексер marked режет текст по тем же правилам, что и полный разбор.
 */
export function renderStreamingMarkdownBlocks(text: string): StreamingMarkdownBlock[] {
  const tokens = marked.lexer(text);
  let openIndex = -1;
  for (let index = tokens.length - 1; index >= 0; index--) {
    if ((tokens[index]?.raw ?? "").trim().length > 0) {
      openIndex = index;
      break;
    }
  }
  const blocks: StreamingMarkdownBlock[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const raw = tokens[index]?.raw ?? "";
    if (raw.trim().length === 0) continue;
    const html = index === openIndex ? renderFresh(raw) : renderMarkdown(raw);
    if (html.trim().length > 0) blocks.push({ key: index, html });
  }
  return blocks;
}

function renderFresh(text: string): string {
  return DOMPurify.sanitize(marked.parse(text) as string);
}
