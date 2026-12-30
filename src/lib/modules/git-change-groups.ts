// Группировка измененных файлов для вкладки «Изменения»: сначала файлы,
// которые правила текущая сессия, затем остальное рабочее дерево.

import type { GitChangedFile } from "./session-git";

export interface GitChangeGroup {
  key: "session" | "other";
  title: string;
  changes: GitChangedFile[];
}

export function groupGitChanges(
  changes: readonly GitChangedFile[],
  isSessionFile: (path: string) => boolean,
): GitChangeGroup[] {
  const session: GitChangedFile[] = [];
  const other: GitChangedFile[] = [];
  for (const change of changes) {
    (isSessionFile(change.path) ? session : other).push(change);
  }
  const groups: GitChangeGroup[] = [];
  if (session.length > 0) groups.push({ key: "session", title: "В этой сессии", changes: session });
  if (other.length > 0) groups.push({ key: "other", title: "Еще в папке", changes: other });
  return groups;
}
