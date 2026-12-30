// Наличие папки сессии: если папку или worktree удалили вне Onto, сессия
// остается историей - здесь проверка и реактивное состояние для баннера.

import { reactive } from "vue";

import { folderExists } from "../api/files";
import { clearRemovedWorktreePath, isRemovedWorktreePath } from "./removed-worktrees";

/** По cwd: true - папки на диске нет (сессия только для чтения истории). */
export const folderMissingByCwd = reactive<Record<string, boolean>>({});
const pendingChecks = new Map<string, Promise<boolean>>();

export function isFolderMissing(cwd: string): boolean {
  return folderMissingByCwd[cwd] === true;
}

/** Перепроверяет папку (открытие сессии, фокус окна, восстановление).
 *  Возвращает true, если папка на месте (или проверка не удалась). */
export function refreshFolderExists(cwd: string): Promise<boolean> {
  const running = pendingChecks.get(cwd);
  if (running) return running;
  const check = folderExists(cwd)
    .then((exists) => {
      if (exists) {
        delete folderMissingByCwd[cwd];
        // Папку вернули (восстановили worktree или создали заново): снимаем
        // пометку удаленной, чтобы сессии снова показывались в списке.
        if (isRemovedWorktreePath(cwd)) clearRemovedWorktreePath(cwd);
      } else {
        folderMissingByCwd[cwd] = true;
      }
      return exists;
    })
    .catch(() => true)
    .finally(() => pendingChecks.delete(cwd));
  pendingChecks.set(cwd, check);
  return check;
}
