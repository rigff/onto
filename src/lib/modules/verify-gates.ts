// Чистая логика проверок после хода (B3): разбор списка команд из поля
// настроек, подписи отчета для ленты. Без DOM и Vue.

import type { VerifyCommandResult, VerifyReport } from "../types";

export const VERIFY_COMMANDS_LIMIT = 8;
export const VERIFY_COMMAND_MAX_CHARS = 300;
export const VERIFY_MAX_ATTEMPTS_LIMIT = 5;
export const VERIFY_MAX_ATTEMPTS_DEFAULT = 2;

/** Поле настроек ("одна команда в строке") -> список команд. */
export function parseVerifyCommands(text: string): string[] {
  return sanitizeVerifyCommands(text.split(/\r?\n/));
}

/** Чистка списка команд: без пустых и дублей, с лимитами длины и числа. */
export function sanitizeVerifyCommands(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const line = item.trim().slice(0, VERIFY_COMMAND_MAX_CHARS);
    if (line.length === 0 || cleaned.includes(line)) continue;
    cleaned.push(line);
    if (cleaned.length >= VERIFY_COMMANDS_LIMIT) break;
  }
  return cleaned;
}

export function formatVerifyCommands(commands: string[]): string {
  return commands.join("\n");
}

export function sameVerifyCommands(left: string[], right: string[]): boolean {
  return (
    left.length === right.length && left.every((value, index) => value === right[index])
  );
}

/** Короткий итог отчета: "Проверки прошли: 2 из 2" или "Проверка не прошла: ...". */
export function verifySummaryLabel(report: VerifyReport): string {
  const total = report.results.length;
  if (report.ok) {
    return total === 1 ? "Проверка прошла" : `Проверки прошли: ${total} из ${total}`;
  }
  const failed = report.results.find((result) => !result.ok);
  if (!failed) return "Проверки не прошли";
  return total === 1
    ? `Проверка не прошла: ${failed.command}`
    : `Проверки не прошли (${report.results.filter((result) => !result.ok).length} из ${total}): ${failed.command}`;
}

/** Итог одной команды для строки списка: "прошла", "код 1". */
export function verifyResultLabel(result: VerifyCommandResult): string {
  if (result.ok) return "прошла";
  if (result.exitCode === null || result.exitCode === undefined) return "не завершилась";
  return `код ${result.exitCode}`;
}
