// Резюме контекста после /compact: CLI кладет его в сессию user-сообщением
// с пометкой isCompactSummary (в транскрипте) и isSynthetic (в потоке).
// Это не сообщение пользователя, поэтому показываем его свернутой карточкой.

import type { CompactStats, DisplayMessage } from "../types";
import { formatTokenCount } from "./context-window";
import { formatDuration } from "./timestamps";

// Вступление, которое CLI неизменно дописывает к резюме: по нему узнаем
// компактизацию в потоке, где отдельного флага isCompactSummary нет.
const SUMMARY_PREFIX =
  "This session is being continued from a previous conversation that ran out of context.";

// Служебные хвосты, которые CLI дописывает после текста модели: путь к
// транскрипту и инструкция продолжить.
const TRAILING_CLI_NOTES = [
  "\nIf you need specific details from before compaction",
  "\nContinue the conversation from where it left off",
  "\nRecent messages are preserved verbatim",
  "\nYour REPL VM state has been cleared",
];

export function isCompactSummaryText(text: string): boolean {
  return text.trimStart().startsWith(SUMMARY_PREFIX);
}

/** Тело резюме без служебной обвязки CLI: вступления, пометки Summary:,
 *  пути к транскрипту и инструкции продолжить. */
export function compactSummaryBody(text: string): string {
  let body = text.trim();
  if (isCompactSummaryText(body)) {
    const lineEnd = body.indexOf("\n");
    body = lineEnd >= 0 ? body.slice(lineEnd + 1).trimStart() : "";
  }
  body = body.replace(/^Summary:\s*\n/, "");
  let cut = body.length;
  for (const note of TRAILING_CLI_NOTES) {
    const found = body.indexOf(note);
    if (found >= 0 && found < cut) cut = found;
  }
  body = body.slice(0, cut).trimEnd();
  // У ручного /compact в конце иногда остается одиночный закрывающий тег.
  return body.replace(/\s*<\/summary>$/i, "").trimEnd();
}

/** Строка статистики сжатия: "711.3k -> 17.9k ток. · 26 с". */
export function compactSummaryStatsLabel(stats?: CompactStats): string {
  if (!stats) return "";
  const parts: string[] = [];
  if (stats.preTokens !== undefined && stats.postTokens !== undefined) {
    parts.push(`${formatTokenCount(stats.preTokens)} -> ${formatTokenCount(stats.postTokens)} ток.`);
  } else if (stats.preTokens !== undefined) {
    parts.push(`${formatTokenCount(stats.preTokens)} ток.`);
  }
  if (stats.durationMs !== undefined) parts.push(formatDuration(stats.durationMs));
  return parts.join(" · ");
}

/**
 * Порядок блока сжатия в ленте: сначала чип /compact, потом резюме и вывод
 * команды. В транскрипте CLI пишет резюме раньше строки команды, а в потоке
 * с другого устройства эхо команды приходит позже вывода: чип, оказавшийся
 * после резюме, возвращаем на место перед ним.
 */
export function orderCompactBlock(messages: DisplayMessage[]): DisplayMessage[] {
  const ordered = [...messages];
  for (let index = 0; index < ordered.length; index++) {
    if (ordered[index]?.kind !== "compact_summary") continue;
    const slot = compactCommandSlotAfter(ordered, index);
    if (slot < 0) continue;
    const [chip] = ordered.splice(slot, 1);
    if (chip) ordered.splice(index, 0, chip);
  }
  return ordered;
}

/** Ближайший чип /compact после резюме: между ними только вывод команды. */
function compactCommandSlotAfter(messages: DisplayMessage[], summaryIndex: number): number {
  for (let index = summaryIndex + 1; index < messages.length; index++) {
    const message = messages[index];
    if (!message) return -1;
    if (message.kind === "command") {
      return message.text.trim() === "/compact" ? index : -1;
    }
    if (message.kind !== "command_output" && message.kind !== "notification") return -1;
  }
  return -1;
}
