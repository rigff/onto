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
