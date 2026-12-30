// Git diff одного файла из поповера ветки: против HEAD для отслеживаемых
// и сравнение с пустым файлом для неотслеживаемых (новых) файлов.

import { runShellCommand } from "../api/shell";
import { diffStats, parseUnifiedDiff, type DiffLine, type DiffStats } from "./diff";
import type { GitChangedFile, GitWorkspaceStatus } from "./session-git";

const MAX_DIFF_CHARS = 120_000;

export interface GitFileDiff {
  lines: DiffLine[];
  stats: DiffStats;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Абсолютный путь файла репозитория (path от корня репозитория). */
export function repoAbsolutePath(cwd: string, repoPrefix: string, repoPath: string): string {
  const base = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = base.split("/");
  const depth = repoPrefix.split("/").filter(Boolean).length;
  if (depth > 0) parts.splice(Math.max(0, parts.length - depth), depth);
  return `${parts.join("/")}/${repoPath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

function diffFailure(result: { stdout: string; stderr: string }, fallback: string): Error {
  const detail = (result.stderr.trim() || result.stdout.trim()).replace(/\r\n/g, "\n").slice(0, 300);
  return new Error(detail || fallback);
}

/** Git diff файла; кидает понятную ошибку, если git не дал diff. */
export async function readGitFileDiff(
  cwd: string,
  status: GitWorkspaceStatus,
  change: GitChangedFile,
): Promise<GitFileDiff> {
  let result;
  if (change.untracked) {
    const absolute = repoAbsolutePath(cwd, status.repoPrefix, change.path);
    result = await runShellCommand(cwd, `git diff --no-color --no-index -- /dev/null ${shellQuote(absolute)}`);
    // no-index возвращает 1, когда файлы отличаются: это нормальный diff.
    if (result.exitCode !== 0 && result.exitCode !== 1 && !result.stdout.trim()) {
      throw diffFailure(result, "Не удалось получить diff файла");
    }
  } else {
    const pathspec = shellQuote(`:/${change.path.replace(/\\/g, "/")}`);
    result = await runShellCommand(cwd, `git diff --no-color HEAD -- ${pathspec}`);
    if (!result.stdout.trim()) {
      // В репозитории без первого коммита HEAD еще не существует: смотрим индекс.
      const cached = await runShellCommand(cwd, `git diff --no-color --cached -- ${pathspec}`);
      if (cached.stdout.trim() || cached.exitCode === 0) result = cached;
    }
    if (result.exitCode !== 0 && !result.stdout.trim()) {
      throw diffFailure(result, "Не удалось получить diff файла");
    }
  }
  const output = result.stdout.replace(/\r\n/g, "\n");
  const lines = parseUnifiedDiff(output.slice(0, MAX_DIFF_CHARS));
  return { lines, stats: diffStats(lines) };
}
