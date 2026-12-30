// Чистая логика памяти проекта (B7): выжимка решений из сессии, промпт для
// модели и дописывание раздела в CLAUDE.md.

import type { DisplayMessage, SessionTab } from "../types";

const MAX_DIGEST_CHARS = 12_000;
const MAX_MESSAGE_CHARS = 1_200;
const MAX_MESSAGES_IN_DIGEST = 30;
const MAX_HEADING_TITLE_CHARS = 60;

/** Сжатая переписка сессии для выжимки: последние реплики людей и Claude. */
export function collectSessionDigest(tab: SessionTab, query = ""): string {
  const entries: DisplayMessage[] = tab.messages.filter(
    (message) => (message.kind === "user" || message.kind === "assistant") && message.text.trim().length > 0,
  );
  const lines: string[] = [];
  let budget = MAX_DIGEST_CHARS;
  let used = 0;
  for (let index = entries.length - 1; index >= 0 && used < MAX_MESSAGES_IN_DIGEST; index -= 1) {
    const message = entries[index];
    if (!message) continue;
    const label = message.kind === "user" ? "Вы" : "Claude";
    const text = message.text.trim().slice(0, MAX_MESSAGE_CHARS);
    const line = `${label}: ${text}`;
    if (line.length > budget) break;
    lines.push(line);
    budget -= line.length + 1;
    used += 1;
  }
  let digest = lines.reverse().join("\n\n");
  const needle = query.trim().toLowerCase();
  if (needle) {
    // Подсказка модели, на чем сфокусировать выжимку (связка с поиском истории).
    digest += `\n\nФокус выжимки: ${query.trim()}`;
  }
  return digest;
}

export function buildDigestPrompt(sessionTitle: string, digest: string): string {
  return [
    "Сделай короткую выжимку решений и договоренностей из этой сессии для файла памяти проекта CLAUDE.md.",
    "Русский язык, 3-7 пунктов списка: только устойчивые факты (решения, правила, ограничения, где что лежит). Без вступлений, без заголовков и без markdown-разметки кроме дефисов списка.",
    `Сессия: ${sessionTitle.trim() || "без названия"}`,
    "Переписка:\n" + digest,
  ].join("\n\n");
}

function formatDate(nowMs: number): string {
  const date = new Date(nowMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

function headingTitle(title: string): string {
  const compact = title.replace(/\s+/g, " ").trim() || "сессия";
  return compact.length > MAX_HEADING_TITLE_CHARS
    ? `${compact.slice(0, MAX_HEADING_TITLE_CHARS - 1).trimEnd()}…`
    : compact;
}

/** Дописывает выжимку отдельным разделом с датой к существующему тексту. */
export function appendMemoryDigest(
  existing: string,
  digest: string,
  sessionTitle: string,
  nowMs = Date.now(),
): string {
  const body = digest.trim();
  if (!body) return existing;
  const section = `## Решения из сессии «${headingTitle(sessionTitle)}» (${formatDate(nowMs)})\n\n${body}\n`;
  const base = existing.trimEnd();
  return base.length > 0 ? `${base}\n\n${section}` : section;
}
