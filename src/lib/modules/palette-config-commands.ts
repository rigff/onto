// Команды палитры, меняющие настройки активной сессии: режим разрешений
// и модель из каталога.

import type { SessionTab } from "../types";
import { modelCatalog } from "./models";
import {
  NO_TAB_HINT,
  paletteCommand,
  type PaletteCommand,
} from "./palette-command";
import { PERMISSION_MODES, permissionModeLabel } from "./permission-modes";
import { changeModel, cyclePermissionMode, setPermissionMode } from "./session-manager";

export function permissionCommands(tab: SessionTab | null): PaletteCommand[] {
  const current = tab?.permissionMode ?? "default";
  const commands: PaletteCommand[] = [
    paletteCommand({
      id: "mode-next",
      title: "Следующий режим разрешений",
      shortcut: "Ctrl+Shift+M",
      hint: tab ? `сейчас: ${permissionModeLabel(current)}` : NO_TAB_HINT,
      icon: "circleDot",
      disabled: !tab,
      keywords: "режим разрешений переключить следующий permission mode",
      run: () => {
        if (tab) void cyclePermissionMode(tab.id);
      },
    }),
  ];
  for (const mode of PERMISSION_MODES) {
    commands.push(
      paletteCommand({
        id: `mode:${mode.value}`,
        title: `Режим: ${mode.label}`,
        hint: tab ? mode.hint : NO_TAB_HINT,
        icon: "circleDot",
        selected: mode.value === current,
        disabled: !tab,
        keywords: `режим разрешений ${mode.label} ${mode.hint} ${mode.value} permission`,
        run: () => {
          if (tab) void setPermissionMode(tab.id, mode.value);
        },
      }),
    );
  }
  return commands;
}

export function modelCommands(tab: SessionTab | null): PaletteCommand[] {
  if (modelCatalog.value.length === 0) {
    return [
      paletteCommand({
        id: "model-empty",
        title: "Модель: каталог еще не загружен",
        hint: "загрузится при запуске сессии",
        icon: "asterisk",
        disabled: true,
        keywords: "модель сменить каталог model",
        run: () => {},
      }),
    ];
  }
  return modelCatalog.value.map((model) =>
    paletteCommand({
      id: `model:${model.value}`,
      title: `Модель: ${model.displayName}`,
      hint: tab ? model.resolvedModel || model.description : NO_TAB_HINT,
      icon: "asterisk",
      selected: tab?.modelChoice === model.value,
      disabled: !tab,
      keywords: `модель сменить ${model.value} ${model.displayName} ${model.description} ${model.resolvedModel}`,
      run: () => {
        if (tab) void changeModel(tab.id, model.value);
      },
    }),
  );
}
