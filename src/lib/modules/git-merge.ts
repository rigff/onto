// Незавершенные операции git (merge, rebase, cherry-pick, revert): выбор
// стороны конфликта для файла, продолжение и прерывание операции.

import { runShellCommand } from "../api/shell";
import { gitFailureText } from "./git-errors";
import { refreshGitStatus, type GitOperationKind } from "./session-git";

export type ConflictSide = "ours" | "theirs";

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function rootSpec(path: string): string {
  return shellQuote(`:/${path.replace(/\\/g, "/")}`);
}

/** Берет версию файла из своей или чужой стороны конфликта и помечает
 *  конфликт разрешенным (git add). */
export async function takeConflictSide(
  cwd: string,
  path: string,
  side: ConflictSide,
): Promise<string> {
  const spec = rootSpec(path);
  const checkout = await runShellCommand(cwd, `git checkout --${side} -- ${spec}`);
  if (checkout.exitCode !== 0) {
    throw new Error(gitFailureText(checkout, "Не удалось взять версию файла"));
  }
  const add = await runShellCommand(cwd, `git add -- ${spec}`);
  if (add.exitCode !== 0) {
    throw new Error(gitFailureText(add, "Не удалось отметить конфликт разрешенным"));
  }
  await refreshGitStatus(cwd);
  return `Файл ${path}: выбрана ${side === "ours" ? "наша" : "их"} версия`;
}

function continueCommand(kind: GitOperationKind): string {
  switch (kind) {
    case "merge":
      return "git commit --no-edit";
    case "rebase":
      return "GIT_EDITOR=true git rebase --continue";
    case "cherry-pick":
      return "GIT_EDITOR=true git cherry-pick --continue";
    case "revert":
      return "GIT_EDITOR=true git revert --continue";
  }
}

function abortCommand(kind: GitOperationKind): string {
  switch (kind) {
    case "merge":
      return "git merge --abort";
    case "rebase":
      return "git rebase --abort";
    case "cherry-pick":
      return "git cherry-pick --abort";
    case "revert":
      return "git revert --abort";
  }
}

export async function continueGitOperation(cwd: string, kind: GitOperationKind): Promise<string> {
  const result = await runShellCommand(cwd, continueCommand(kind));
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось продолжить операцию"));
  }
  return "Операция продолжена";
}

export async function abortGitOperation(cwd: string, kind: GitOperationKind): Promise<string> {
  const result = await runShellCommand(cwd, abortCommand(kind));
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось прервать операцию"));
  }
  return "Операция прервана";
}
