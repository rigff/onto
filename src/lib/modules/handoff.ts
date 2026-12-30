// Handoff-бриф (B8): короткая выжимка для передачи сессии другому
// ассистенту или на другое устройство (цель, сделано, осталось, риски).

import type { SessionTab } from "../types";
import { collectSessionDigest } from "./memory-draft";
import { specPromptText, type SessionSpec } from "./session-spec";

/** Промпт модели: бриф по переписке и закрепленной задаче сессии. */
export function buildHandoffPrompt(tab: SessionTab, spec: SessionSpec | null): string {
  const sections = [
    "Составь короткий handoff-бриф для передачи этой сессии Claude Code другому ассистенту или на другое устройство.",
    "Русский язык, обычный текст с пометками жирным, 10-16 строк. Разделы: Цель, Сделано, Осталось, Риски и вопросы. Только факты из переписки и задачи, без вступления.",
    `Сессия: ${tab.title.trim() || "без названия"}`,
    `Папка: ${tab.cwd}`,
  ];
  const specText = specPromptText(spec);
  if (specText) sections.push("Закрепленная задача сессии:\n" + specText);
  sections.push("Переписка:\n" + collectSessionDigest(tab));
  return sections.join("\n\n");
}

/** Запасной бриф без модели: задача и последний итог ассистента. */
export function buildFallbackHandoff(tab: SessionTab, spec: SessionSpec | null): string {
  const lines: string[] = [];
  lines.push(`**Цель:** ${spec?.goal?.trim() || tab.title.trim() || "не сформулирована"}`);
  if (spec?.criteria?.trim()) lines.push("", "**Критерии приемки:**", spec.criteria.trim());
  if (spec?.constraints?.trim()) lines.push("", "**Ограничения:**", spec.constraints.trim());
  const lastAssistant = [...tab.messages]
    .reverse()
    .find((message) => message.kind === "assistant" && message.text.trim().length > 0);
  if (lastAssistant) {
    lines.push("", "**Последний итог ассистента:**", lastAssistant.text.trim().slice(0, 1200));
  }
  lines.push("", "**Осталось и риски:** сверьтесь с последними сообщениями ленты.");
  return lines.join("\n");
}
