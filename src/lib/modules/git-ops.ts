// Операции с коммитами из истории: переключение (detached HEAD), ветка или
// тег от коммита, revert, cherry-pick и reset --keep. При конфликте операция
// остается незавершенной: панель git предложит разрешить файлы и продолжить.

import { runShellCommand } from "../api/shell";
import { gitFailureText } from "./git-errors";
import { refreshGitStatus } from "./session-git";

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function isConflictOutput(result: { stdout: string; stderr: string }): boolean {
  const output = `${result.stderr}\n${result.stdout}`;
  return /CONFLICT \(|Automatic merge failed|could not apply|error: could not revert|error: could not apply/i.test(
    output,
  );
}

export async function checkoutGitCommit(cwd: string, hash: string): Promise<string> {
  const result = await runShellCommand(cwd, `git switch --detach ${shellQuote(hash)}`);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось переключиться на коммит"));
  }
  await refreshGitStatus(cwd);
  return `HEAD откреплен на коммите ${hash.slice(0, 7)}: вернуться на ветку можно через меню веток`;
}

export async function createBranchAtCommit(
  cwd: string,
  name: string,
  hash: string,
): Promise<string> {
  const branch = name.trim();
  if (!branch) throw new Error("Введите имя ветки");
  const result = await runShellCommand(
    cwd,
    `git switch -c ${shellQuote(branch)} ${shellQuote(hash)}`,
  );
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось создать ветку от коммита"));
  }
  await refreshGitStatus(cwd);
  return `Ветка ${branch} создана на коммите ${hash.slice(0, 7)} и выбрана`;
}

export async function revertGitCommit(cwd: string, hash: string): Promise<string> {
  // У merge-коммита два родителя: revert требует явную mainline-сторону.
  const parents = await runShellCommand(cwd, `git show -s --format=%P ${shellQuote(hash)}`);
  const parentCount = parents.stdout.trim().split(/\s+/).filter(Boolean).length;
  const mainline = parentCount > 1 ? "-m 1 " : "";
  const result = await runShellCommand(cwd, `git revert --no-edit ${mainline}${shellQuote(hash)}`);
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    if (isConflictOutput(result)) {
      return `Конфликт при отмене коммита ${hash.slice(0, 7)}: разрешите файлы в панели git и продолжите revert`;
    }
    throw new Error(gitFailureText(result, "Не удалось отменить коммит"));
  }
  return `Коммит ${hash.slice(0, 7)} отменен новым коммитом`;
}

export async function cherryPickGitCommit(cwd: string, hash: string): Promise<string> {
  const result = await runShellCommand(cwd, `git cherry-pick ${shellQuote(hash)}`);
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    if (isConflictOutput(result)) {
      return `Конфликт при cherry-pick ${hash.slice(0, 7)}: разрешите файлы в панели git и продолжите`;
    }
    throw new Error(gitFailureText(result, "Не удалось применить коммит (cherry-pick)"));
  }
  return `Коммит ${hash.slice(0, 7)} применен в текущую ветку`;
}

export async function resetGitToCommit(cwd: string, hash: string): Promise<string> {
  const result = await runShellCommand(cwd, `git reset --keep ${shellQuote(hash)}`);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось сбросить ветку к коммиту"));
  }
  await refreshGitStatus(cwd);
  return `Ветка сброшена к коммиту ${hash.slice(0, 7)}: неконфликтующие правки сохранены`;
}
