// Режимы разрешений Claude Code: те же значения, что принимает
// --permission-mode и control-запрос set_permission_mode (Shift+Tab в терминале).

export type PermissionMode = "default" | "acceptEdits" | "plan" | "auto" | "bypassPermissions";

export interface PermissionModeOption {
  value: PermissionMode;
  label: string;
  hint: string;
}

export const PERMISSION_MODES: PermissionModeOption[] = [
  { value: "default", label: "обычный режим", hint: "спрашивать разрешения кнопками" },
  { value: "acceptEdits", label: "правка файлов авто", hint: "правки файлов без спроса" },
  { value: "plan", label: "планирование", hint: "только читать и составлять план" },
  { value: "auto", label: "авто-режим", hint: "автономные решения без остановок, как в терминале" },
  { value: "bypassPermissions", label: "без подтверждений", hint: "выполнять всё без вопросов (опасно)" },
];

/** Порядок переключения по Shift+Tab, как в терминале; bypass в цикл не входит. */
const CYCLE_ORDER: PermissionMode[] = ["default", "acceptEdits", "plan", "auto"];

export function permissionModeLabel(mode: string): string {
  return PERMISSION_MODES.find((option) => option.value === mode)?.label ?? mode;
}

export function nextPermissionMode(current: string | undefined): PermissionMode {
  const index = CYCLE_ORDER.indexOf((current ?? "default") as PermissionMode);
  return CYCLE_ORDER[(index + 1) % CYCLE_ORDER.length] ?? "default";
}
