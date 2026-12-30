// Синхронизация с remote: fetch, pull с выбором стратегии при расхождении,
// push с публикацией и force-with-lease, список и добавление remote.

import { runShellCommand } from "../api/shell";
import { gitFailureText } from "./git-errors";
import { gitStatusFor, refreshGitStatus } from "./session-git";

export interface GitPullDiverged {
  kind: "diverged";
  ahead: number;
  behind: number;
  upstream: string;
}

export interface GitPullDone {
  kind: "done";
  summary: string;
}

export type GitPullOutcome = GitPullDone | GitPullDiverged;
export type GitPullStrategy = "merge" | "rebase";

export interface GitPushOptions {
  /** Перезаписать удаленную ветку через git push --force-with-lease. */
  force?: boolean;
  /** Remote из диалога: нужен для публикации ветки без upstream. */
  remote?: string;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function isConflictOutput(result: { stdout: string; stderr: string }): boolean {
  const output = `${result.stderr}\n${result.stdout}`;
  return /CONFLICT \(|Automatic merge failed|could not apply|error: could not revert|error: could not apply/i.test(
    output,
  );
}

export async function readGitRemotes(cwd: string): Promise<string[]> {
  const result = await runShellCommand(cwd, "git remote");
  if (result.exitCode !== 0) return [];
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function addGitRemote(cwd: string, name: string, url: string): Promise<string> {
  const remoteName = name.trim();
  const remoteUrl = url.trim();
  if (!remoteName) throw new Error("Введите имя remote");
  if (!/^[A-Za-z0-9._-]+$/.test(remoteName)) {
    throw new Error("Имя remote: латиница, цифры, точка, дефис и подчеркивание");
  }
  if (!remoteUrl) throw new Error("Введите адрес remote");
  const result = await runShellCommand(
    cwd,
    `git remote add ${shellQuote(remoteName)} ${shellQuote(remoteUrl)}`,
  );
  if (result.exitCode !== 0) throw new Error(gitFailureText(result, "Не удалось добавить remote"));
  return `Remote ${remoteName} добавлен`;
}

/** Обновляет удаленные ветки и счетчики ahead/behind без изменения файлов. */
export async function fetchGit(cwd: string): Promise<string> {
  const result = await runShellCommand(cwd, "git fetch --prune");
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось обновить данные remote (fetch)"));
  }
  await refreshGitStatus(cwd);
  return "Данные remote обновлены";
}

/**
 * Забирает изменения: сначала fetch, затем fast-forward; если ветка разошлась
 * и стратегия не выбрана, возвращает diverged - UI спросит merge или rebase.
 */
export async function pullGitBranch(
  cwd: string,
  strategy?: GitPullStrategy,
): Promise<GitPullOutcome> {
  const fetched = await runShellCommand(cwd, "git fetch --prune");
  if (fetched.exitCode !== 0) {
    throw new Error(gitFailureText(fetched, "Не удалось обновить данные remote (fetch)"));
  }
  await refreshGitStatus(cwd);
  const status = gitStatusFor(cwd);
  if (!status?.isRepo) throw new Error("Папка не git-репозиторий");
  if (status.branch === "HEAD") throw new Error("Открепленный HEAD: переключитесь на ветку");
  if (!status.upstream) throw new Error("У ветки нет upstream: сначала опубликуйте ветку");
  const { ahead, behind, upstream } = status;
  if (behind === 0) {
    return {
      kind: "done",
      summary:
        ahead > 0
          ? `На remote новых изменений нет: локально впереди ${ahead}`
          : "Уже актуально: ветка совпадает с remote",
    };
  }
  if (ahead > 0 && !strategy) return { kind: "diverged", ahead, behind, upstream };
  const command =
    strategy === "rebase"
      ? "GIT_EDITOR=true git pull --rebase --autostash"
      : strategy === "merge"
        ? "git pull --no-rebase --no-edit"
        : "git pull --ff-only";
  const result = await runShellCommand(cwd, command);
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    if (isConflictOutput(result)) {
      const verb = strategy === "rebase" ? "перебазирования" : "слияния";
      return {
        kind: "done",
        summary: `Конфликт при pull (${verb}): разрешите файлы в панели git и продолжите`,
      };
    }
    throw new Error(gitFailureText(result, "Не удалось забрать изменения"));
  }
  const verb = strategy === "rebase" ? "Ветка перебазирована" : "Изменения получены";
  return { kind: "done", summary: `${verb}: коммитов ${behind}` };
}

function upstreamRemote(upstream: string): string {
  const slash = upstream.indexOf("/");
  return slash > 0 ? upstream.slice(0, slash) : "";
}

/** Отправляет ветку: с upstream обычным push (или --force-with-lease для
 *  разошедшейся ветки), без него создает upstream в выбранном remote. */
export async function pushGitBranch(
  cwd: string,
  branch: string,
  upstream: string,
  options: GitPushOptions = {},
): Promise<string> {
  const hasUpstream = Boolean(upstream.trim());
  const knownRemote = hasUpstream ? upstreamRemote(upstream) : "";
  const chosenRemote = options.remote?.trim() ?? "";
  let targetRemote = chosenRemote || knownRemote;
  const needsUpstream = !hasUpstream || (chosenRemote !== "" && chosenRemote !== knownRemote);
  if (needsUpstream) {
    if (!targetRemote) {
      const remotes = await readGitRemotes(cwd);
      if (remotes.length === 0) {
        throw new Error("Нет удаленного репозитория для отправки: добавьте remote");
      }
      targetRemote = remotes.includes("origin") ? "origin" : (remotes[0] ?? "");
    }
    const command = `git push -u ${shellQuote(targetRemote)} ${shellQuote(branch)}`;
    const result = await runShellCommand(cwd, command);
    if (result.exitCode !== 0) throw new Error(gitFailureText(result, "Не удалось отправить ветку"));
    await refreshGitStatus(cwd);
    return `Ветка ${branch} отправлена в ${targetRemote}`;
  }
  const command = options.force ? "git push --force-with-lease" : "git push";
  const result = await runShellCommand(cwd, command);
  if (result.exitCode !== 0) throw new Error(gitFailureText(result, "Не удалось отправить ветку"));
  await refreshGitStatus(cwd);
  return options.force
    ? `Ветка ${branch} отправлена (force)`
    : `Ветка ${branch} отправлена`;
}
