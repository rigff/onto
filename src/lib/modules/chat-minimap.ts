// Мини-карта чата: по маркеру на ход (реплику пользователя или слеш-команду)
// с коротким заголовком и сводкой того, что произошло в ходе.

import type { DisplayMessage } from "../types";
import { formatDuration } from "./timestamps";

export interface ChatTurnMarker {
  id: string;
  /** id DOM-элемента сообщения-якоря: "chat-msg-<id>". */
  anchorId: string;
  title: string;
  description: string;
  /** У хода есть точка отката: файлы можно вернуть до этого сообщения. */
  checkpoint: boolean;
}

const TITLE_MAX_CHARS = 80;
const REPLY_MAX_CHARS = 84;

/** Готовые строки маркера: текст сообщения не меняется, а пересборка
 *  маркеров идет на каждое новое сообщение - кэшируем по объекту сообщения. */
const titleCache = new WeakMap<DisplayMessage, string>();
const replyCache = new WeakMap<DisplayMessage, string>();

interface TurnBucket {
  anchorId: string;
  title: string;
  reply: string;
  toolCount: number;
  thinkingCount: number;
  thinkingMs: number;
  checkpoint: boolean;
}

export function buildChatTurns(messages: DisplayMessage[]): ChatTurnMarker[] {
  const buckets: TurnBucket[] = [];
  let current: TurnBucket | null = null;

  const startBucket = (anchor: DisplayMessage, title: string): TurnBucket => {
    const bucket: TurnBucket = {
      anchorId: `chat-msg-${anchor.id}`,
      title,
      reply: "",
      toolCount: 0,
      thinkingCount: 0,
      thinkingMs: 0,
      checkpoint: anchor.kind === "user" && Boolean(anchor.checkpointId),
    };
    buckets.push(bucket);
    current = bucket;
    return bucket;
  };

  for (const message of messages) {
    if (
      message.kind === "user" ||
      message.kind === "command" ||
      message.kind === "compact_summary"
    ) {
      startBucket(message, turnTitle(message));
      continue;
    }
    // Уведомления о фоновых задачах ход не открывают и не описывают.
    if (message.kind === "notification") continue;
    const bucket = current ?? startBucket(message, implicitTitle(message));
    if (message.kind === "assistant" || message.kind === "command_output") {
      if (!bucket.reply && message.text.trim()) bucket.reply = replyPreview(message);
    } else if (message.kind === "thinking") {
      bucket.thinkingCount++;
      bucket.thinkingMs += message.durationMs ?? 0;
    } else if (message.kind === "tool_use") {
      bucket.toolCount++;
    }
  }

  return buckets.map((bucket) => ({
    id: bucket.anchorId,
    anchorId: bucket.anchorId,
    title: bucket.title,
    description: describeBucket(bucket),
    checkpoint: bucket.checkpoint,
  }));
}

function replyPreview(message: DisplayMessage): string {
  let preview = replyCache.get(message);
  if (preview === undefined) {
    preview = oneLine(message.text, REPLY_MAX_CHARS);
    replyCache.set(message, preview);
  }
  return preview;
}

function turnTitle(message: DisplayMessage): string {
  let title = titleCache.get(message);
  if (title === undefined) {
    if (message.kind === "compact_summary") {
      title = "Контекст сжат";
    } else if (message.kind === "command") {
      title = message.text;
    } else {
      const text = oneLine(message.text, TITLE_MAX_CHARS);
      title = text || (message.images?.length ? "Изображение" : "Сообщение");
    }
    titleCache.set(message, title);
  }
  return title;
}

/** Ход без реплики пользователя (сессия началась с ответа или инструмента). */
function implicitTitle(message: DisplayMessage): string {
  let title = titleCache.get(message);
  if (title === undefined) {
    if (message.kind === "assistant") {
      title = oneLine(message.text, TITLE_MAX_CHARS) || "Ответ ассистента";
    } else if (message.kind === "tool_use") {
      title = message.toolName ?? "Инструмент";
    } else if (message.kind === "thinking") {
      title = "Размышления";
    } else {
      title = "Фрагмент сессии";
    }
    titleCache.set(message, title);
  }
  return title;
}

function describeBucket(bucket: TurnBucket): string {
  const facts: string[] = [];
  if (bucket.toolCount > 0) facts.push(toolsLabel(bucket.toolCount));
  if (bucket.thinkingCount > 0) {
    facts.push(
      bucket.thinkingMs > 0 ? `размышления ${formatDuration(bucket.thinkingMs)}` : "размышления",
    );
  }
  const reply = bucket.reply;
  if (reply && facts.length > 0) return `${reply} · ${facts.join(" · ")}`;
  if (reply) return reply;
  if (facts.length > 0) return facts.join(" · ");
  return "Ожидает ответа";
}

/** "1 инструмент", "2 инструмента", "5 инструментов". */
function toolsLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} инструмент`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} инструмента`;
  return `${count} инструментов`;
}

function oneLine(text: string, maxChars: number): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 1).trimEnd()}...`;
}
