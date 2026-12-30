// Команды палитры над активной сессией: поиск, перечитывание, сжатие
// контекста и управление автопилотом.

import type { SessionTab } from "../types";
import {
  autonomyOf,
  autonomyStatusText,
  formatAutonomyRemaining,
  openAutopilotDialog,
} from "./autonomy";
import { autonomyThresholdFor } from "./autonomy-settings";
import {
  BUSY_HINT,
  NO_TAB_HINT,
  paletteCommand,
  type PaletteCommand,
} from "./palette-command";
import { focusSearchInput, searchOpen, toggleSearch } from "./session-search";
import { controlAutopilot, reloadSession, resumeAutopilot, sendMessage } from "./session-manager";

export function sessionCommands(tab: SessionTab | null): PaletteCommand[] {
  return [
    paletteCommand({
      id: "search-session",
      title: "Поиск по текущей сессии",
      shortcut: "Ctrl+F",
      hint: tab ? null : NO_TAB_HINT,
      icon: "search",
      disabled: !tab,
      keywords: "поиск найти в сессии текст",
      run: () => {
        if (!tab) return;
        if (searchOpen.value) focusSearchInput();
        else toggleSearch();
      },
    }),
    paletteCommand({
      id: "reload-session",
      title: "Перечитать историю сессии",
      shortcut: "Ctrl+R",
      hint: tab ? (tab.busy ? BUSY_HINT : "подхватит правки из терминала") : NO_TAB_HINT,
      icon: "refresh",
      disabled: !tab || tab.busy,
      keywords: "обновить перечитать историю reload",
      run: () => {
        if (tab) void reloadSession(tab.id);
      },
    }),
    paletteCommand({
      id: "compact-session",
      title: "Сжать контекст (/compact)",
      hint: tab ? (tab.busy ? BUSY_HINT : "сожмет историю диалога") : NO_TAB_HINT,
      icon: "layers",
      disabled: !tab || tab.busy,
      keywords: "compact сжать сжатие контекст компакт история",
      run: () => {
        if (tab) void sendMessage(tab.id, "/compact");
      },
    }),
  ];
}

export function autopilotCommands(tab: SessionTab | null): PaletteCommand[] {
  if (!tab) return [];
  const state = autonomyOf(tab.id);
  const startCommand = (title: string): PaletteCommand =>
    paletteCommand({
      id: "autopilot-start",
      title,
      hint: `сам продолжит работу, сжатие при ${autonomyThresholdFor(tab.id)}%`,
      icon: "autopilot",
      keywords: "автопилот автономно запуск включить autopilot",
      run: () => openAutopilotDialog(tab.id),
    });
  const stopCommand = (title: string, hint: string): PaletteCommand =>
    paletteCommand({
      id: "autopilot-stop",
      title,
      hint,
      icon: "stop",
      keywords: "автопилот остановить стоп выключить убрать autopilot stop",
      run: () => {
        void controlAutopilot(tab.id, "stop");
      },
    });
  if (!state) return [startCommand("Запустить автопилот…")];
  if (state.status === "active") {
    return [
      paletteCommand({
        id: "autopilot-pause",
        title: "Автопилот: пауза",
        hint: `осталось ${formatAutonomyRemaining(state.endAt - Date.now())}`,
        icon: "autopilot",
        keywords: "автопилот пауза приостановить autopilot pause",
        run: () => {
          void controlAutopilot(tab.id, "pause");
        },
      }),
      stopCommand("Автопилот: остановить", "остановит автопродолжение"),
    ];
  }
  if (state.status === "paused") {
    return [
      paletteCommand({
        id: "autopilot-resume",
        title: "Автопилот: продолжить",
        hint: autonomyStatusText(state),
        icon: "autopilot",
        keywords: "автопилот продолжить возобновить autopilot resume",
        run: () => {
          void resumeAutopilot(tab.id);
        },
      }),
      stopCommand("Автопилот: остановить", "убрать паузу и состояние автопилота"),
    ];
  }
  return [
    startCommand("Автопилот: запустить заново…"),
    stopCommand("Автопилот: убрать", "завершен: убрать из статус-бара"),
  ];
}
