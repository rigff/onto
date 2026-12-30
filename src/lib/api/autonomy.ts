import { call } from "./call";
import type { AutonomyState } from "../types";

/** Параметры запуска автопилота (общие для окна и веб-клиентов). */
export interface AutonomyStartParams {
  sessionId: string;
  instruction?: string;
  /** Абсолютный дедлайн (мс UNIX-эпохи); если нет - считается от длительности. */
  endAt?: number;
  durationMinutes?: number;
  contextThreshold: number;
  contextWindow: number;
  guardEnabled: boolean;
  maxFailures?: number;
  continueDelayMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  continueText?: string;
  afterCompactText?: string;
  /** Папка сессии: в ней выполняются проверки после хода. */
  cwd?: string;
  /** Команды проверки после каждого хода; пусто - без проверок. */
  verifyCommands?: string[];
  /** Сколько раз упавшую проверку возвращать агенту до паузы. */
  verifyMaxAttempts?: number;
  /** Закрепленная задача сессии (цель, критерии, ограничения) для проверок. */
  spec?: string;
  /** Лимит расходов смены в долларах; 0 или нет - без лимита. */
  budgetUsd?: number;
}

export type AutonomyAction = "pause" | "resume" | "stop" | "extend";

/** Состояние автопилота всех сессий на хосте. */
export function autonomyState(): Promise<AutonomyState[]> {
  return call<AutonomyState[]>("autonomy_state");
}

/** Запуск автопилота: бэкенд запоминает состояние и начинает вести сессию. */
export function autonomyStart(params: AutonomyStartParams): Promise<AutonomyState> {
  return call<AutonomyState>("autonomy_start", { request: params });
}

/** Пауза, продолжение, остановка или продление автопилота. */
export function autonomyControl(
  sessionId: string,
  action: AutonomyAction,
  options: { minutes?: number; reason?: string } = {},
): Promise<void> {
  return call<void>("autonomy_control", {
    request: { sessionId, action, minutes: options.minutes, reason: options.reason },
  });
}
