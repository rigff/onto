// Действия активной сессии в палитре Ctrl+K: git и коммит, пресет папки,
// экспорт, остановка хода, вкладка, фокус ввода и проводник.

import { openInExplorer } from "../api/files";
import { isTauri } from "../api/transport";
import type { SessionTab } from "../types";
import { plural } from "./activity-summary";
import { openCommitDialog } from "./commit-dialog";
import { folderPresetFor, folderPresetSummary, openFolderPresetDialog } from "./folder-presets";
import { requestGitPanel } from "./git-panel";
import {
  BUSY_HINT,
  NO_TAB_HINT,
  paletteCommand,
  type PaletteCommand,
} from "./palette-command";
import { autonomyOf, autonomyStatusText } from "./autonomy";
import { openCapabilitiesDialog } from "./capabilities-dialog";
import { openHandoffDialog } from "./handoff-dialog";
import { openNightDialog } from "./night-dialog";
import { openProjectMemoryDialog } from "./project-memory";
import { openRetroDialog } from "./retro-dialog";
import { requestSpecEdit } from "./session-spec";
import { exportSessionMarkdown } from "./session-export-action";
import { gitStatusFor, initGitRepository, refreshGitStatus } from "./session-git";
import { closeTab, interrupt, pinSessionTab } from "./session-manager";
import { sessionDisplayTitle } from "./session-titles";
import { focusComposer } from "./ui-focus";

function commitCommand(tab: SessionTab | null): PaletteCommand {
  const status = tab ? gitStatusFor(tab.cwd) : null;
  let hint = "выбор файлов, сообщение и amend";
  let disabled = !tab;
  if (!tab) hint = NO_TAB_HINT;
  else if (tab.busy) {
    hint = BUSY_HINT;
    disabled = true;
  } else if (status && !status.isRepo) {
    hint = "папка сессии не git-репозиторий";
    disabled = true;
  } else if (status && status.dirtyCount === 0) {
    hint = "в рабочем дереве нет изменений";
    disabled = true;
  } else if (status) {
    hint = `${status.dirtyCount} ${plural(status.dirtyCount, "изменение", "изменения", "изменений")} в дереве · выбор файлов и amend`;
  }
  return paletteCommand({
    id: "git-commit-session",
    title: "Закоммитить изменения…",
    hint,
    icon: "check",
    disabled,
    keywords: "git коммит закоммитить commit изменения файлы сессии сообщение amend",
    run: async () => {
      if (!tab) return;
      await refreshGitStatus(tab.cwd);
      openCommitDialog(tab.id);
    },
  });
}

function gitInitCommand(tab: SessionTab | null): PaletteCommand {
  const status = tab ? gitStatusFor(tab.cwd) : null;
  let hint = tab ? `создать репозиторий в ${tab.cwd}` : NO_TAB_HINT;
  let disabled = !tab || tab.busy || status?.isRepo === true || status === null;
  if (!tab) hint = NO_TAB_HINT;
  else if (status?.isRepo) hint = "git-репозиторий уже есть";
  else if (tab.busy) hint = BUSY_HINT;
  else if (!status) hint = "состояние git еще не прочитано: повторите через секунду";
  return paletteCommand({
    id: "git-init",
    title: "Git: инициализировать репозиторий…",
    hint,
    icon: "gitBranch",
    disabled,
    keywords: "git init инициализировать репозиторий создать папка без git",
    run: async () => {
      if (!tab) return;
      try {
        await initGitRepository(tab.cwd);
      } catch (error) {
        console.warn("[onto] Не удалось инициализировать git:", error);
      }
    },
  });
}

function gitPanelCommand(tab: SessionTab | null): PaletteCommand {
  const status = tab ? gitStatusFor(tab.cwd) : null;
  let hint = NO_TAB_HINT;
  if (tab) {
    if (status && !status.isRepo) {
      hint = "папка не git-репозиторий: сначала «Git: инициализировать репозиторий»";
    } else if (status) {
      const changes = `${status.dirtyCount} ${plural(status.dirtyCount, "изменение", "изменения", "изменений")}`;
      hint = `ветка ${status.branch || "git"} · ${changes}`;
    } else {
      hint = "ветка, измененные файлы и diff";
    }
  }
  return paletteCommand({
    id: "git-show-changes",
    title: "Показать ветку и изменения git",
    hint,
    icon: "layers",
    disabled: !tab || status?.isRepo === false,
    keywords: "git ветка изменения diff статус файлы посмотреть показать",
    run: () => {
      if (tab) requestGitPanel(tab.id);
    },
  });
}

function gitHistoryCommand(tab: SessionTab | null): PaletteCommand {
  const status = tab ? gitStatusFor(tab.cwd) : null;
  let hint = tab ? "последние коммиты, ветки и их изменения" : NO_TAB_HINT;
  if (tab && status && !status.isRepo) {
    hint = "папка не git-репозиторий: сначала «Git: инициализировать репозиторий»";
  }
  return paletteCommand({
    id: "git-history",
    title: "Показать историю коммитов git",
    hint,
    icon: "clock",
    disabled: !tab || status?.isRepo === false,
    keywords: "git история коммиты лог log commits ветки branches",
    run: () => {
      if (tab) requestGitPanel(tab.id, "history");
    },
  });
}

function folderPresetCommand(tab: SessionTab | null): PaletteCommand {
  const preset = tab ? folderPresetFor(tab.cwd) : null;
  let hint = NO_TAB_HINT;
  if (tab) hint = (preset && folderPresetSummary(preset)) || tab.cwd;
  return paletteCommand({
    id: "folder-preset-session",
    title: "Пресет папки сессии…",
    hint,
    icon: "sliders",
    disabled: !tab,
    keywords: "пресет папки настройки автопилот модель режим промпт folder preset",
    run: () => {
      if (tab) openFolderPresetDialog(tab.cwd);
    },
  });
}

function exportCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "export-session",
    title: "Экспортировать сессию в Markdown",
    shortcut: "Ctrl+Shift+S",
    hint: tab ? "сохранить переписку в .md" : NO_TAB_HINT,
    icon: "download",
    disabled: !tab,
    keywords: "экспорт сохранить markdown md выгрузка сессия",
    run: () => {
      if (!tab) return;
      void exportSessionMarkdown(tab).catch((error: unknown) => {
        console.error("[onto] Не удалось экспортировать сессию:", error);
      });
    },
  });
}

function stopTurnCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "stop-turn",
    title: "Остановить текущий ход",
    shortcut: "Esc",
    hint: tab ? (tab.busy ? "прервать ответ и остановить задачи" : "ход не идет") : NO_TAB_HINT,
    icon: "stop",
    disabled: !tab || !tab.busy,
    keywords: "стоп остановить прервать interrupt stop ход ответ",
    run: () => {
      if (tab) void interrupt(tab.id);
    },
  });
}

function tabCommands(tab: SessionTab | null): PaletteCommand[] {
  const title = tab ? sessionDisplayTitle(tab.id, tab.title) : NO_TAB_HINT;
  return [
    paletteCommand({
      id: "close-tab",
      title: "Закрыть текущую вкладку",
      shortcut: "Ctrl+W",
      hint: title,
      icon: "x",
      disabled: !tab,
      keywords: "закрыть вкладку close tab",
      run: () => {
        if (tab) void closeTab(tab.id);
      },
    }),
    paletteCommand({
      id: "pin-tab",
      title: "Закрепить вкладку",
      hint: !tab ? NO_TAB_HINT : tab.pinned ? "вкладка уже закреплена" : title,
      icon: "pin",
      disabled: !tab || tab.pinned,
      keywords: "закрепить вкладку пин pin workspace",
      run: () => {
        if (tab) pinSessionTab(tab.id);
      },
    }),
  ];
}

function focusComposerCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "focus-composer",
    title: "Фокус в поле ввода сообщения",
    shortcut: "Ctrl+I",
    hint: tab ? null : NO_TAB_HINT,
    icon: "text",
    disabled: !tab,
    keywords: "фокус ввод поле сообщение композер написать",
    run: () => {
      if (tab) focusComposer();
    },
  });
}

function explorerCommand(tab: SessionTab | null): PaletteCommand {
  const available = isTauri();
  return paletteCommand({
    id: "open-session-folder",
    title: "Открыть папку сессии в проводнике",
    hint: !tab ? NO_TAB_HINT : available ? tab.cwd : "только в окне приложения",
    icon: "folderOpen",
    disabled: !tab || !available,
    keywords: "открыть папку проводник explorer каталог",
    run: () => {
      if (!tab) return;
      void openInExplorer(tab.cwd).catch((error: unknown) => {
        console.error("[onto] Не удалось открыть папку:", error);
      });
    },
  });
}

/** Память проекта: CLAUDE.md/AGENTS.md и выжимка решений из этой сессии. */
function memoryCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "project-memory",
    title: "Память проекта…",
    hint: tab ? "CLAUDE.md, AGENTS.md и выжимка решений из сессии" : NO_TAB_HINT,
    icon: "file",
    disabled: !tab,
    keywords: "память memory claude.md agents.md инструкции решения правила проекта",
    run: () => {
      if (tab) openProjectMemoryDialog({ cwd: tab.cwd, tabId: tab.id });
    },
  });
}

function specCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "session-spec",
    title: "Задача сессии…",
    hint: tab ? "цель, критерии приемки и ограничения над лентой" : NO_TAB_HINT,
    icon: "pin",
    disabled: !tab,
    keywords: "задача spec спека критерии приемки ограничения цель карточка",
    run: () => {
      if (tab) requestSpecEdit();
    },
  });
}

/** MCP-серверы, скиллы, команды и подагенты папки сессии. */
function capabilitiesCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "session-capabilities",
    title: "Возможности сессии…",
    hint: tab ? "MCP, скиллы, команды и подагенты" : NO_TAB_HINT,
    icon: "grid",
    disabled: !tab,
    keywords: "возможности mcp серверы скиллы skills команды commands подагенты agents сущности",
    run: () => {
      if (tab) openCapabilitiesDialog(tab.id);
    },
  });
}

/** Ночная смена: очередь задач из .onto-night.md и автопилот на ночь. */
function nightCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "night-shift",
    title: "Ночная смена…",
    hint: tab ? "очередь задач из .onto-night.md и автопилот на ночь" : NO_TAB_HINT,
    icon: "moon",
    disabled: !tab,
    keywords: "ночная смена night очередь задачи автопилот запуск на ночь",
    run: () => {
      if (tab) openNightDialog(tab.id);
    },
  });
}

/** Ретро смены автопилота: длительность, расход, ошибки и повторы. */
function retroCommand(tab: SessionTab | null): PaletteCommand {
  const state = tab ? autonomyOf(tab.id) : undefined;
  let hint = NO_TAB_HINT;
  if (tab) hint = state ? autonomyStatusText(state) : "автопилот в сессии не запускался";
  return paletteCommand({
    id: "autopilot-retro",
    title: "Ретро автопилота…",
    hint,
    icon: "clock",
    disabled: !tab || !state,
    keywords: "ретро retro отчет смена автопилот расход стоимость ошибки повторы стоимость",
    run: () => {
      if (tab) openRetroDialog(tab.id);
    },
  });
}

function handoffCommand(tab: SessionTab | null): PaletteCommand {
  return paletteCommand({
    id: "session-handoff",
    title: "Собрать handoff-бриф…",
    hint: tab ? "цель, сделано, осталось, риски для новой сессии" : NO_TAB_HINT,
    icon: "download",
    disabled: !tab,
    keywords: "handoff бриф передача сводка новая сессия другое устройство",
    run: () => {
      if (tab) openHandoffDialog(tab.id);
    },
  });
}

export function sessionActionCommands(tab: SessionTab | null): PaletteCommand[] {
  return [
    commitCommand(tab),
    gitPanelCommand(tab),
    gitHistoryCommand(tab),
    gitInitCommand(tab),
    folderPresetCommand(tab),
    memoryCommand(tab),
    specCommand(tab),
    handoffCommand(tab),
    capabilitiesCommand(tab),
    nightCommand(tab),
    retroCommand(tab),
    exportCommand(tab),
    stopTurnCommand(tab),
    ...tabCommands(tab),
    focusComposerCommand(tab),
    explorerCommand(tab),
  ];
}
