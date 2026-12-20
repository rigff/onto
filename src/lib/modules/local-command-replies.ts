// Текстовые ответы Onto на локальные слеш-команды, которые выполняются
// сразу, не дожидаясь конца хода (/context, /model без аргументов).

import type { SessionTab } from "../types";
import { contextWindowForModel, formatTokenCount } from "./context-window";
import { modelCatalog } from "./models";

/** Сводка использования контекста по данным последнего вызова модели. */
export function formatContextReport(tab: SessionTab): string {
  const used = tab.contextUsed;
  if (!used) {
    return "Данных о контексте пока нет: дождитесь первого ответа модели.";
  }
  const model = tab.contextModel ?? tab.model;
  const window =
    contextWindowForModel(tab.contextModel) ?? contextWindowForModel(tab.model) ?? tab.contextWindow;
  const lines = ["**Контекст сессии**", ""];
  if (model) lines.push(`- Модель: \`${model}\``);
  if (window) {
    const percent = Math.min(100, Math.round((used / window) * 100));
    lines.push(`- Занято: ${formatTokenCount(used)} из ${formatTokenCount(window)} (${percent}%)`);
  } else {
    lines.push(`- Занято: ${formatTokenCount(used)}`);
  }
  const breakdown = tab.contextBreakdown;
  if (breakdown && breakdown.input + breakdown.cacheRead + breakdown.cacheCreation > 0) {
    lines.push(`- Вход: ${formatTokenCount(breakdown.input)}`);
    lines.push(`- Из кэша: ${formatTokenCount(breakdown.cacheRead)}`);
    lines.push(`- Запись в кэш: ${formatTokenCount(breakdown.cacheCreation)}`);
  }
  return lines.join("\n");
}

/** Текущая модель и доступные варианты из каталога. */
export function formatModelReport(tab: SessionTab): string {
  const lines = ["**Текущая модель сессии**", ""];
  lines.push(tab.model ? `- Сейчас: \`${tab.model}\`` : "- Сейчас: модель еще не определена");
  if (modelCatalog.value.length > 0) {
    lines.push("", "Доступные модели:", "");
    for (const option of modelCatalog.value) {
      const description = option.description ? ` - ${option.description}` : "";
      lines.push(`- \`${option.value}\` -> ${option.resolvedModel}${description}`);
    }
  } else {
    lines.push("", "Каталог моделей еще не загружен.");
  }
  lines.push("", "Сменить: `/model <значение>`, например `/model sonnet`.");
  return lines.join("\n");
}
