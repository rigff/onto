// Группировка списка сессий по рабочему каталогу для сайдбара.

import type { SessionMeta } from "../types";

export interface SessionGroup {
  cwd: string;
  folder: string;
  sessions: SessionMeta[];
}

/** Группирует сессии по каталогу; свежие папки и сессии внутри - сверху. */
export function groupSessionsByFolder(sessions: SessionMeta[]): SessionGroup[] {
  const byFolder = new Map<string, SessionMeta[]>();
  for (const session of sessions) {
    const list = byFolder.get(session.cwd) ?? [];
    list.push(session);
    byFolder.set(session.cwd, list);
  }
  return [...byFolder.entries()]
    .map(([cwd, list]) => ({
      cwd,
      folder: folderName(cwd),
      sessions: [...list].sort((left, right) => right.lastUpdatedMs - left.lastUpdatedMs),
    }))
    .sort(
      (left, right) =>
        (right.sessions[0]?.lastUpdatedMs ?? 0) - (left.sessions[0]?.lastUpdatedMs ?? 0),
    );
}

/** Имя папки из полного пути: последний сегмент без слешей. */
export function folderName(cwd: string): string {
  const segments = cwd.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? cwd;
}
