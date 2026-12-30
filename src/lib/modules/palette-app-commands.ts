// Глобальные команды палитры Ctrl+K: закрытые вкладки, фокус на сессии,
// тема оформления и масштаб интерфейса.

import { useSidebarVisibility } from "../composables/useSidebarVisibility";
import { useTheme } from "../composables/useTheme";
import { useUiScale } from "../composables/useUiScale";
import { lastClosedTab } from "./closed-tabs";
import { paletteCommand, type PaletteCommand } from "./palette-command";
import { reopenClosedTab } from "./session-manager";

export function appCommands(): PaletteCommand[] {
  const closed = lastClosedTab();
  const { theme, setTheme } = useTheme();
  const { scale, setScale } = useUiScale();
  const { focusSessions } = useSidebarVisibility();
  const percent = Math.round(scale.value * 100);
  const nextTheme = theme.value === "dark" ? "light" : "dark";
  return [
    paletteCommand({
      id: "reopen-closed-tab",
      title: "Вернуть закрытую вкладку",
      shortcut: "Ctrl+Shift+T",
      hint: closed ? closed.title : "закрытых вкладок нет",
      icon: "clock",
      disabled: !closed,
      keywords: "вернуть открыть закрытую вкладку reopen closed tab история",
      run: () => {
        void reopenClosedTab();
      },
    }),
    paletteCommand({
      id: "focus-sessions",
      title: "Фокус на панель сессий",
      shortcut: "Ctrl+Shift+E",
      hint: "перейти к списку сессий и папок",
      icon: "panelLeft",
      keywords: "фокус панель сессии сайдбар explorer sidebar",
      run: () => focusSessions(),
    }),
    paletteCommand({
      id: "toggle-theme",
      title: "Переключить тему",
      hint: `сейчас: ${theme.value === "dark" ? "темная" : "светлая"} · на ${nextTheme === "dark" ? "темную" : "светлую"}`,
      icon: theme.value === "dark" ? "sun" : "moon",
      keywords: "тема светлая темная переключить оформление theme",
      run: () => setTheme(nextTheme),
    }),
    paletteCommand({
      id: "zoom-in",
      title: "Увеличить масштаб",
      shortcut: "Ctrl+=",
      hint: `сейчас: ${percent}%`,
      icon: "plus",
      keywords: "масштаб увеличить zoom больше крупнее",
      run: () => setScale(scale.value + 0.1),
    }),
    paletteCommand({
      id: "zoom-out",
      title: "Уменьшить масштаб",
      shortcut: "Ctrl+-",
      hint: `сейчас: ${percent}%`,
      icon: "minus",
      keywords: "масштаб уменьшить zoom меньше мельче",
      run: () => setScale(scale.value - 0.1),
    }),
    paletteCommand({
      id: "zoom-reset",
      title: "Масштаб 100%",
      shortcut: "Ctrl+0",
      hint: `сейчас: ${percent}%`,
      icon: "circleDot",
      disabled: percent === 100,
      keywords: "масштаб сбросить reset zoom 100",
      run: () => setScale(1),
    }),
  ];
}
