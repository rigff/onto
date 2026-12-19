// Shell-команды из строки ввода с префиксом "!": выполняются локально в
// каталоге сессии; результат уходит в контекст тегами bash-режима Claude
// Code, чтобы модель видела команду и вывод и могла ответить.

import type { ShellCommandResult } from "../api/shell";

/** Строка ввода - shell-команда: начинается с "!" и не пустая после него. */
export function isShellCommandInput(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 1 && trimmed.startsWith("!");
}

/** Команда без ведущего "!": "! git status" -> "git status". */
export function shellCommandOf(text: string): string {
  return text.trim().slice(1).trim();
}

/**
 * Сообщение для CLI в тех же тегах, которыми Claude Code описывает
 * bash-режим в транскрипте: модель получает команду, вывод и код возврата.
 */
export function formatShellContext(command: string, result: ShellCommandResult): string {
  return [
    `<bash-input>${command}</bash-input>`,
    `<bash-stdout>${result.stdout}</bash-stdout>`,
    `<bash-stderr>${result.stderr}</bash-stderr>`,
    `<bash-exit-code>${result.exitCode ?? "null"}</bash-exit-code>`,
  ].join("\n");
}

/** Запись bash-режима из транскрипта сессии. */
export interface BashHistoryEntry {
  command?: string;
  stdout: string;
  stderr: string;
  exitCode?: number;
  /** В записи есть вывод или код возврата: нужна карточка вывода. */
  hasOutput: boolean;
}

/**
 * Разбирает user-сообщение транскрипта с тегами bash-режима: наш контекст
 * (команда и вывод одним сообщением) и раздельные записи терминального
 * Claude Code (команда отдельно, вывод отдельно).
 */
export function parseBashHistoryMessage(text: string): BashHistoryEntry | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<bash-")) return null;
  const command = readTag(trimmed, "bash-input");
  const stdout = readTag(trimmed, "bash-stdout");
  const stderr = readTag(trimmed, "bash-stderr");
  const exitCodeText = readTag(trimmed, "bash-exit-code");
  const hasOutputTags = trimmed.includes("<bash-stdout>") || trimmed.includes("<bash-stderr>");
  if (!command && !hasOutputTags) return null;
  const exitCode =
    exitCodeText !== "" && Number.isFinite(Number(exitCodeText)) ? Number(exitCodeText) : undefined;
  return {
    command: command.trim() || undefined,
    stdout,
    stderr,
    exitCode,
    hasOutput: hasOutputTags || exitCode !== undefined,
  };
}

function readTag(text: string, name: string): string {
  const found = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return found?.[1] ?? "";
}
