// Сборка команд палитры (Ctrl+K): навигация по приложению и папкам, затем
// действия над активной сессией. В настройках активная сессия скрыта, поэтому
// ее команды показываются недоступными, а не срабатывают вслепую.

import { useSidebarVisibility } from "../composables/useSidebarVisibility";
import { appCommands } from "./palette-app-commands";
import { paletteCommand, type PaletteCommand } from "./palette-command";
import { modelCommands, permissionCommands } from "./palette-config-commands";
import { sessionActionCommands } from "./palette-session-actions";
import { autopilotCommands, sessionCommands } from "./palette-session-commands";
import { sessionDisplayTitle } from "./session-titles";
import {
  activeTab,
  createSession,
  LAST_NEW_SESSION_CWD_KEY,
  newSessionDialogOpen,
  openSession,
  recentSessions,
} from "./session-manager";
import { openSettingsTab, settingsTabActive } from "./settings-tab";
import { focusComposer } from "./ui-focus";

const { toggle: toggleSidebar } = useSidebarVisibility();
const MAX_FOLDER_COMMANDS = 5;

function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Недавние рабочие каталоги: последний каталог новой сессии тоже попадает в список. */
function recentFolders(): string[] {
  const folders: string[] = [];
  for (const session of recentSessions.value) {
    if (session.cwd && !folders.includes(session.cwd)) folders.push(session.cwd);
    if (folders.length >= MAX_FOLDER_COMMANDS) break;
  }
  try {
    const last = localStorage.getItem(LAST_NEW_SESSION_CWD_KEY);
    if (last && !folders.includes(last) && folders.length < MAX_FOLDER_COMMANDS) folders.push(last);
  } catch {
    // Хранилище недоступно: обойдемся недавними сессиями.
  }
  return folders;
}

function navigationCommands(): PaletteCommand[] {
  const commands: PaletteCommand[] = [
    paletteCommand({
      id: "open-settings",
      title: "Открыть настройки",
      shortcut: "Ctrl+,",
      icon: "settings",
      keywords: "настройки параметры конфигурация settings",
      run: () => openSettingsTab(),
    }),
    paletteCommand({
      id: "new-session",
      title: "Новая сессия…",
      hint: "выбрать рабочий каталог",
      shortcut: "Ctrl+N",
      icon: "plus",
      keywords: "новая сессия создать открыть каталог папка",
      run: () => {
        newSessionDialogOpen.value = true;
      },
    }),
  ];
  for (const cwd of recentFolders()) {
    commands.push(
      paletteCommand({
        id: `new-session-folder:${cwd}`,
        title: `Новая сессия в папке ${folderName(cwd)}`,
        hint: cwd,
        icon: "folderOpen",
        keywords: `новая сессия папка каталог ${cwd}`,
        run: () => {
          void createSession(cwd).then(() => focusComposer());
        },
      }),
    );
  }
  const lastSession = recentSessions.value[0];
  if (lastSession) {
    commands.push(
      paletteCommand({
        id: "open-last-session",
        title: "Открыть последнюю сессию",
        hint: sessionDisplayTitle(lastSession.id, lastSession.title),
        icon: "clock",
        keywords: `последняя недавняя сессия ${lastSession.title} ${lastSession.cwd}`,
        run: () => {
          void openSession(lastSession).then(() => focusComposer());
        },
      }),
    );
  }
  commands.push(
    paletteCommand({
      id: "toggle-sidebar",
      title: "Скрыть или показать панель сессий",
      shortcut: "Ctrl+B",
      icon: "panelLeft",
      keywords: "сайдбар панель сессий скрыть показать sidebar",
      run: () => toggleSidebar(),
    }),
  );
  return commands;
}

/** Все команды палитры в порядке показа: навигация, затем действия сессии. */
export function paletteCommands(): PaletteCommand[] {
  const tab = settingsTabActive.value ? null : activeTab.value;
  return [
    ...navigationCommands(),
    ...appCommands(),
    ...sessionCommands(tab),
    ...sessionActionCommands(tab),
    ...autopilotCommands(tab),
    ...permissionCommands(tab),
    ...modelCommands(tab),
  ];
}

export type { PaletteCommand } from "./palette-command";
