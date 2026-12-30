// Точки отката (checkpoints): теневые снимки рабочей папки сессии на границе
// хода. Снимки хранит хост в данных приложения, поэтому команды одинаково
// работают в окне Tauri и на веб-клиентах.

import { call } from "./call";

export type CheckpointKind = "pre" | "post" | "auto";

export interface CheckpointInfo {
  id: string;
  createdAtMs: number;
  fileCount: number;
  /** Сколько файлов ход изменил относительно снимка "до"; null - неизвестно. */
  changedFiles?: number | null;
  kind: CheckpointKind;
  sessionId: string;
  turnId: string;
}

/** Что сделает откат с файлом: вернет к содержимому снимка или удалит. */
export type RestoreAction = "restore" | "remove";

export interface RestoreStep {
  path: string;
  action: RestoreAction;
}

/** Что откатывать: весь каталог к снимку или только файлы одного хода. */
export type RestoreScope = "all" | "turn";

export interface RestorePlan {
  checkpoint: CheckpointInfo;
  /** Файлы, которые изменятся при откате к выбранному снимку. */
  files: RestoreStep[];
  /** Файлы, измененные после конца хода: нужен явный выбор пользователя. */
  conflicts: RestoreStep[];
  /** Снимок после хода найден: без него поздние правки не отследить. */
  hasPostSnapshot: boolean;
  /** Можно ли откатить только файлы этого хода (нужна пара до/после). */
  canRestoreTurn: boolean;
}

export interface RestoreOutcome {
  done: boolean;
  restored: number;
  removed: number;
  /** При отказе без force: файлы, измененные после хода. */
  conflicts: RestoreStep[];
}

/** Один файл сводного diff между снимками (или снимком и текущим состоянием). */
export interface ChangedFile {
  path: string;
  /** added | modified | deleted. */
  kind: string;
  added: number;
  removed: number;
  /** Unified diff файла. */
  diff: string;
}

/** Сводка изменений: файлы со своим diff и общие счетчики строк. */
export interface ChangesSummary {
  files: ChangedFile[];
  added: number;
  removed: number;
}

/** Итог отката одного файла к снимку. */
export interface FileRestoreOutcome {
  changed: boolean;
  removed: boolean;
}

export type CheckpointCreateKind = Exclude<CheckpointKind, "auto">;

export function createCheckpoint(
  cwd: string,
  kind: CheckpointCreateKind,
  sessionId: string,
  turnId: string,
): Promise<CheckpointInfo> {
  return call<CheckpointInfo>("checkpoint_create", { cwd, kind, sessionId, turnId });
}

export function listCheckpoints(cwd: string, sessionId: string | null): Promise<CheckpointInfo[]> {
  return call<CheckpointInfo[]>("checkpoint_list", { cwd, sessionId });
}

export function loadRestorePlan(
  cwd: string,
  id: string,
  scope: RestoreScope = "all",
): Promise<RestorePlan> {
  return call<RestorePlan>("checkpoint_restore_plan", { cwd, id, scope });
}

export function restoreCheckpoint(
  cwd: string,
  id: string,
  force: boolean,
  scope: RestoreScope = "all",
): Promise<RestoreOutcome> {
  return call<RestoreOutcome>("checkpoint_restore", { cwd, id, force, scope });
}

/** Сводный diff от снимка к снимку; без to - к текущему состоянию папки. */
export function checkpointDiff(
  cwd: string,
  fromId: string,
  toId?: string,
): Promise<ChangesSummary> {
  return call<ChangesSummary>("checkpoint_diff", { cwd, fromId, toId: toId ?? null });
}

/** Откатывает один файл к снимку (остальные файлы не трогаются). */
export function restoreCheckpointFile(
  cwd: string,
  id: string,
  path: string,
): Promise<FileRestoreOutcome> {
  return call<FileRestoreOutcome>("checkpoint_restore_file", { cwd, id, path });
}
