import { call } from "./call";

/** Итог локальной shell-команды из строки ввода с "!". */
export interface ShellCommandResult {
  stdout: string;
  stderr: string;
  /** Код возврата; null - процесс убит сигналом. */
  exitCode: number | null;
}

/** Выполняет shell-команду в каталоге сессии без участия модели. */
export function runShellCommand(cwd: string, command: string): Promise<ShellCommandResult> {
  return call<ShellCommandResult>("run_shell_command", { cwd, command });
}
