// Общая форма команды палитры (Ctrl+K) и подсказки для недоступных действий.

import type { IconName } from "./icons";

export const NO_TAB_HINT = "нет активной сессии";
export const BUSY_HINT = "идет ответ: дождитесь конца хода";

export interface PaletteCommand {
  id: string;
  title: string;
  hint: string | null;
  shortcut: string | null;
  icon: IconName;
  selected: boolean;
  disabled: boolean;
  keywords: string;
  run: () => void | Promise<void>;
}

export type PaletteCommandSeed = Pick<PaletteCommand, "id" | "title" | "icon" | "keywords" | "run"> &
  Partial<Pick<PaletteCommand, "hint" | "shortcut" | "selected" | "disabled">>;

/** Команда с безопасными значениями по умолчанию. */
export function paletteCommand(seed: PaletteCommandSeed): PaletteCommand {
  return { hint: null, shortcut: null, selected: false, disabled: false, ...seed };
}

/** Совпадение команды с запросом: заголовок, подсказка и ключевые слова. */
export function paletteCommandMatches(command: PaletteCommand, needle: string): boolean {
  if (!needle) return true;
  return `${command.title} ${command.hint ?? ""} ${command.keywords}`.toLowerCase().includes(needle);
}
