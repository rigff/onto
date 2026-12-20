// Размер окна контекста по имени модели. Транскрипт хранит модель без
// суффикса ("deepseek-flash"), а каталог моделей - полное имя с окном
// ("deepseek-flash[1m]"); окно читается из суффикса в квадратных скобках.

import { findModelOptionByResolved } from "./models";

/** Окно из суффикса имени: "[1m]" - миллион, "[128k]" - 128 тысяч. */
export function parseContextWindowSuffix(modelName?: string): number | undefined {
  if (!modelName) return undefined;
  const match = /\[(\d+(?:\.\d+)?)([kKmM])\]\s*$/.exec(modelName);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const unit = match[2]?.toLowerCase() === "m" ? 1_000_000 : 1_000;
  return Math.round(amount * unit);
}

/** Окно контекста модели; короткое имя ищется в каталоге моделей. */
export function contextWindowForModel(modelName?: string): number | undefined {
  if (!modelName) return undefined;
  const direct = parseContextWindowSuffix(modelName);
  if (direct) return direct;
  const option = findModelOptionByResolved(modelName);
  return parseContextWindowSuffix(option?.resolvedModel);
}

/** Компактная запись числа токенов: 950, 25.2k, 1M. */
export function formatTokenCount(count: number): string {
  if (count >= 1_000_000) return `${trimTrailingZero((count / 1_000_000).toFixed(1))}M`;
  if (count >= 1000) return `${trimTrailingZero((count / 1000).toFixed(1))}k`;
  return String(count);
}

function trimTrailingZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value;
}
