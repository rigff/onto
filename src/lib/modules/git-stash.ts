// Stash: спрятать текущие изменения (включая новые файлы), показать список
// и применить/удалить запись.

import { runShellCommand } from "../api/shell";
import { gitFailureText } from "./git-errors";
import { refreshGitStatus } from "./session-git";

export interface GitStashEntry {
  /** Ссылка вида stash@{0}. */
  ref: string;
  /** Сообщение записи: "onto: 30.12 16:00" или WIP on ... */
  message: string;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function isConflictOutput(result: { stdout: string; stderr: string }): boolean {
  const output = `${result.stderr}\n${result.stdout}`;
  return /CONFLICT \(|Automatic merge failed|could not apply/i.test(output);
}

function stashStamp(now = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(now.getDate())}.${pad(now.getMonth() + 1)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export async function readGitStashes(cwd: string): Promise<GitStashEntry[]> {
  const result = await runShellCommand(cwd, "git stash list --format=%gd%x09%gs");
  if (result.exitCode !== 0) return [];
  return result.stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [ref = "", ...messageParts] = line.split("\t");
      const message = messageParts.join("\t").trim();
      return { ref, message: message || ref };
    })
    .filter((entry) => entry.ref.length > 0);
}

export async function stashGitChanges(cwd: string): Promise<string> {
  const message = `onto: ${stashStamp()}`;
  const result = await runShellCommand(cwd, `git stash push -u -m ${shellQuote(message)}`);
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось спрятать изменения"));
  }
  if (/No local changes to save/i.test(`${result.stdout}\n${result.stderr}`)) {
    throw new Error("Нечего прятать: рабочее дерево чистое");
  }
  return `Изменения спрятаны: ${message}`;
}

/** Применяет запись stash; pop убирает ее при успехе. Конфликт возвращает
 *  подсказку и оставляет файлы с конфликтом в панели изменений. */
export async function applyGitStash(cwd: string, ref: string, pop: boolean): Promise<string> {
  const result = await runShellCommand(cwd, `git stash ${pop ? "pop" : "apply"} ${shellQuote(ref)}`);
  await refreshGitStatus(cwd);
  if (result.exitCode !== 0) {
    if (isConflictOutput(result)) {
      return `Stash ${ref} применен с конфликтами: разрешите файлы в панели git`;
    }
    throw new Error(gitFailureText(result, "Не удалось применить stash"));
  }
  return pop ? `Stash ${ref} применен и убран из списка` : `Stash ${ref} применен`;
}

export async function dropGitStash(cwd: string, ref: string): Promise<string> {
  const result = await runShellCommand(cwd, `git stash drop ${shellQuote(ref)}`);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось удалить stash"));
  }
  return `Stash ${ref} удален`;
}
