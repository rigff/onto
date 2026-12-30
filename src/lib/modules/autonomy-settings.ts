// Настройки автопилота: порог сжатия контекста, паузы, тексты продолжения
// и правила безопасности. Хранятся на устройстве и уходят в autonomy_start;
// значения по умолчанию совпадают с константами src-tauri/src/autonomy.rs.

import { reactive, ref } from "vue";

import {
  sanitizeVerifyCommands,
  VERIFY_MAX_ATTEMPTS_DEFAULT,
  VERIFY_MAX_ATTEMPTS_LIMIT,
} from "./verify-gates";

/** Полный набор настроек запуска автопилота (глобальные значения по
 *  умолчанию или переопределения конкретной сессии). */
export interface AutonomyLaunchSettings {
  thresholdPercent: number;
  guardEnabled: boolean;
  maxFailures: number;
  continueDelaySeconds: number;
  retryBaseSeconds: number;
  retryMaxSeconds: number;
  continueText: string;
  afterCompactText: string;
  /** Команды проверки после каждого хода; пусто - без проверок. */
  verifyCommands: string[];
  /** Сколько раз упавшую проверку возвращаем агенту до паузы. */
  verifyMaxAttempts: number;
  /** Лимит расходов смены в долларах; 0 - без лимита. */
  budgetUsd: number;
}

/** Что сессия переопределила относительно общих настроек. */
export type AutonomySessionOverrides = Partial<AutonomyLaunchSettings>;

const SESSION_OVERRIDES_KEY = "onto.autonomy-sessions";

const KEYS = {
  threshold: "onto.autonomy-threshold",
  guard: "onto.autonomy-guard",
  maxFailures: "onto.autonomy-max-failures",
  continueDelay: "onto.autonomy-continue-delay",
  retryBase: "onto.autonomy-retry-base",
  retryMax: "onto.autonomy-retry-max",
  continueText: "onto.autonomy-continue-text",
  afterCompactText: "onto.autonomy-after-compact-text",
  verifyCommands: "onto.autonomy-verify-commands",
  verifyAttempts: "onto.autonomy-verify-attempts",
  budget: "onto.autonomy-budget",
  lastDuration: "onto.autonomy-last-duration",
} as const;

/** Пресеты длительности автопилота (минуты). */
export const AUTONOMY_DURATION_CHOICES = [
  { minutes: 60, label: "1 ч" },
  { minutes: 120, label: "2 ч" },
  { minutes: 240, label: "4 ч" },
  { minutes: 480, label: "8 ч" },
] as const;
export const AUTONOMY_DEFAULT_DURATION_MINUTES = 480;
export const AUTONOMY_CUSTOM_TIME_DEFAULT = "07:30";
export const AUTONOMY_EXTEND_MINUTES = 60;
export const AUTONOMY_THRESHOLD_CHOICES = [70, 80, 85, 90] as const;
/** Короткое описание правил безопасности для тумблера и предупреждения. */
export const AUTONOMY_GUARD_HINT =
  "Запрещены git push, смена remote, gh, сборка release и tauri dev/build, reset/rebase/clean, --no-verify";
export const AUTONOMY_GUARD_OFF_WARNING =
  "Правила выключены: агенту разрешены git push, удаление и переписывание истории";

/** Значения по умолчанию (совпадают с константами бэкенда). */
export const AUTONOMY_DEFAULTS = {
  thresholdPercent: 85,
  maxFailures: 5,
  continueDelaySeconds: 1.5,
  retryBaseSeconds: 30,
  retryMaxSeconds: 300,
  continueText:
    "Продолжай автономную работу по инструкции: следующая задача. Если работы больше нет, напиши короткий итог и заверши ответ отдельной строкой AUTOPILOT_DONE.",
  afterCompactText:
    "Контекст диалога сжат. Проверь git status: незакоммиченные правки доведи и закоммить. Затем продолжай следующую задачу по инструкции. Если работы больше нет, напиши короткий итог и заверши ответ отдельной строкой AUTOPILOT_DONE.",
  verifyMaxAttempts: VERIFY_MAX_ATTEMPTS_DEFAULT,
  budgetUsd: 0,
} as const;

/** Потолок лимита расходов смены: совпадает с BUDGET_MAX_USD бэкенда. */
export const AUTONOMY_BUDGET_MAX_USD = 100_000;

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === "") return fallback;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= min && value <= max) return value;
  } catch {
    // Хранилище недоступно: значение по умолчанию.
  }
  return fallback;
}

function readText(key: string, fallback: string): string {
  try {
    const value = localStorage.getItem(key);
    if (value !== null && value.trim().length > 0) return value;
  } catch {
    // Хранилище недоступно: значение по умолчанию.
  }
  return fallback;
}

function readGuard(): boolean {
  try {
    return localStorage.getItem(KEYS.guard) !== "off";
  } catch {
    return true;
  }
}

function readVerifyCommands(): string[] {
  try {
    const raw = localStorage.getItem(KEYS.verifyCommands);
    if (!raw) return [];
    return sanitizeVerifyCommands(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Переполнение хранилища не критично: настройка проживет до перезапуска.
  }
}

function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Хранилище недоступно: значение по умолчанию и так в памяти.
  }
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Порог сжатия контекста в процентах окна. */
export const autonomyThresholdPercent = ref(
  Math.round(readNumber(KEYS.threshold, AUTONOMY_DEFAULTS.thresholdPercent, 50, 95)),
);
/** Запреты git push, gh, сборки release и разрушительных git-команд. */
export const autonomyGuardEnabled = ref(readGuard());
/** Сколько ошибок API подряд до паузы. */
export const autonomyMaxFailures = ref(
  Math.round(readNumber(KEYS.maxFailures, AUTONOMY_DEFAULTS.maxFailures, 1, 50)),
);
/** Пауза перед очередным продолжением, секунды. */
export const autonomyContinueDelaySeconds = ref(
  readNumber(KEYS.continueDelay, AUTONOMY_DEFAULTS.continueDelaySeconds, 0, 60),
);
/** Первая пауза перед повтором после ошибки API, секунды. */
export const autonomyRetryBaseSeconds = ref(
  Math.round(readNumber(KEYS.retryBase, AUTONOMY_DEFAULTS.retryBaseSeconds, 5, 600)),
);
/** Потолок паузы между повторами после ошибок API, секунды. */
export const autonomyRetryMaxSeconds = ref(
  Math.round(readNumber(KEYS.retryMax, AUTONOMY_DEFAULTS.retryMaxSeconds, 30, 3600)),
);
/** Текст автопродолжения (по нему же лента узнает чип). */
export const autonomyContinueText = ref(readText(KEYS.continueText, AUTONOMY_DEFAULTS.continueText));
/** Текст продолжения после сжатия контекста (по нему лента узнает чип). */
export const autonomyAfterCompactText = ref(readText(KEYS.afterCompactText, AUTONOMY_DEFAULTS.afterCompactText));
/** Команды проверки после хода: пусто - автопилот продолжает без проверок. */
export const autonomyVerifyCommands = ref<string[]>(readVerifyCommands());
/** Сколько раз упавшую проверку возвращаем агенту до паузы. */
export const autonomyVerifyMaxAttempts = ref(
  Math.round(readNumber(KEYS.verifyAttempts, AUTONOMY_DEFAULTS.verifyMaxAttempts, 1, VERIFY_MAX_ATTEMPTS_LIMIT)),
);
/** Лимит расходов смены в долларах: 0 - без лимита. */
export const autonomyBudgetUsd = ref(
  readNumber(KEYS.budget, AUTONOMY_DEFAULTS.budgetUsd, 0, AUTONOMY_BUDGET_MAX_USD),
);

/** Последняя выбранная длительность: диалог запуска откроется на ней же. */
export const autonomyLastDurationMinutes = ref(
  Math.round(readNumber(KEYS.lastDuration, AUTONOMY_DEFAULT_DURATION_MINUTES, 1, 24 * 60)),
);

export function rememberAutonomyDuration(minutes: number): void {
  const next = Math.round(clamp(minutes, 1, 24 * 60, AUTONOMY_DEFAULT_DURATION_MINUTES));
  autonomyLastDurationMinutes.value = next;
  write(KEYS.lastDuration, String(next));
}

export function setAutonomyThreshold(value: number): void {
  const next = clamp(Math.round(value), 50, 95, AUTONOMY_DEFAULTS.thresholdPercent);
  autonomyThresholdPercent.value = next;
  write(KEYS.threshold, String(next));
}

export function setAutonomyGuardEnabled(value: boolean): void {
  autonomyGuardEnabled.value = value;
  write(KEYS.guard, value ? "on" : "off");
}

export function setAutonomyMaxFailures(value: number): void {
  const next = clamp(Math.round(value), 1, 50, AUTONOMY_DEFAULTS.maxFailures);
  autonomyMaxFailures.value = next;
  write(KEYS.maxFailures, String(next));
}

export function setAutonomyContinueDelaySeconds(value: number): void {
  const next = Math.round(clamp(value, 0, 60, AUTONOMY_DEFAULTS.continueDelaySeconds) * 10) / 10;
  autonomyContinueDelaySeconds.value = next;
  write(KEYS.continueDelay, String(next));
}

export function setAutonomyRetryBaseSeconds(value: number): void {
  const next = clamp(Math.round(value), 5, 600, AUTONOMY_DEFAULTS.retryBaseSeconds);
  autonomyRetryBaseSeconds.value = next;
  write(KEYS.retryBase, String(next));
  if (autonomyRetryMaxSeconds.value < next) setAutonomyRetryMaxSeconds(next);
}

export function setAutonomyRetryMaxSeconds(value: number): void {
  const next = clamp(Math.round(value), 30, 3600, AUTONOMY_DEFAULTS.retryMaxSeconds);
  if (next < autonomyRetryBaseSeconds.value) {
    setAutonomyRetryBaseSeconds(next);
  }
  autonomyRetryMaxSeconds.value = next;
  write(KEYS.retryMax, String(next));
}

export function setAutonomyContinueText(text: string): void {
  const value = text.trim().length > 0 ? text : AUTONOMY_DEFAULTS.continueText;
  autonomyContinueText.value = value;
  if (value === AUTONOMY_DEFAULTS.continueText) forget(KEYS.continueText);
  else write(KEYS.continueText, value);
}

export function setAutonomyAfterCompactText(text: string): void {
  const value = text.trim().length > 0 ? text : AUTONOMY_DEFAULTS.afterCompactText;
  autonomyAfterCompactText.value = value;
  if (value === AUTONOMY_DEFAULTS.afterCompactText) forget(KEYS.afterCompactText);
  else write(KEYS.afterCompactText, value);
}

/** Текущие общие значения: база для любой сессии. */
export function globalAutonomySettings(): AutonomyLaunchSettings {
  return {
    thresholdPercent: autonomyThresholdPercent.value,
    guardEnabled: autonomyGuardEnabled.value,
    maxFailures: autonomyMaxFailures.value,
    continueDelaySeconds: autonomyContinueDelaySeconds.value,
    retryBaseSeconds: autonomyRetryBaseSeconds.value,
    retryMaxSeconds: autonomyRetryMaxSeconds.value,
    continueText: autonomyContinueText.value,
    afterCompactText: autonomyAfterCompactText.value,
    verifyCommands: [...autonomyVerifyCommands.value],
    verifyMaxAttempts: autonomyVerifyMaxAttempts.value,
    budgetUsd: autonomyBudgetUsd.value,
  };
}

export function setAutonomyVerifyCommands(commands: string[]): void {
  const cleaned = sanitizeVerifyCommands(commands);
  autonomyVerifyCommands.value = cleaned;
  if (cleaned.length === 0) forget(KEYS.verifyCommands);
  else write(KEYS.verifyCommands, JSON.stringify(cleaned));
}

export function setAutonomyVerifyMaxAttempts(value: number): void {
  const next = clamp(Math.round(value), 1, VERIFY_MAX_ATTEMPTS_LIMIT, AUTONOMY_DEFAULTS.verifyMaxAttempts);
  autonomyVerifyMaxAttempts.value = next;
  write(KEYS.verifyAttempts, String(next));
}

/** Лимит расходов смены: 0 выключает контроль и не пишется в хранилище. */
export function setAutonomyBudgetUsd(value: number): void {
  const rounded = Math.round(value * 100) / 100;
  const next = clamp(rounded, 0, AUTONOMY_BUDGET_MAX_USD, AUTONOMY_DEFAULTS.budgetUsd);
  autonomyBudgetUsd.value = next;
  if (next === 0) forget(KEYS.budget);
  else write(KEYS.budget, String(next));
}

/** Приводит прочитанные переопределения к известным полям и диапазонам. */
export function sanitizeAutonomyOverrides(raw: unknown): AutonomySessionOverrides {
  if (typeof raw !== "object" || raw === null) return {};
  const source = raw as Record<string, unknown>;
  const result: AutonomySessionOverrides = {};
  if (typeof source.thresholdPercent === "number" && Number.isFinite(source.thresholdPercent)) {
    result.thresholdPercent = clamp(Math.round(source.thresholdPercent), 50, 95, AUTONOMY_DEFAULTS.thresholdPercent);
  }
  if (typeof source.guardEnabled === "boolean") result.guardEnabled = source.guardEnabled;
  if (typeof source.maxFailures === "number" && Number.isFinite(source.maxFailures)) {
    result.maxFailures = clamp(Math.round(source.maxFailures), 1, 50, AUTONOMY_DEFAULTS.maxFailures);
  }
  if (typeof source.continueDelaySeconds === "number" && Number.isFinite(source.continueDelaySeconds)) {
    result.continueDelaySeconds = clamp(source.continueDelaySeconds, 0, 60, AUTONOMY_DEFAULTS.continueDelaySeconds);
  }
  if (typeof source.retryBaseSeconds === "number" && Number.isFinite(source.retryBaseSeconds)) {
    result.retryBaseSeconds = clamp(Math.round(source.retryBaseSeconds), 5, 600, AUTONOMY_DEFAULTS.retryBaseSeconds);
  }
  if (typeof source.retryMaxSeconds === "number" && Number.isFinite(source.retryMaxSeconds)) {
    result.retryMaxSeconds = clamp(Math.round(source.retryMaxSeconds), 30, 3600, AUTONOMY_DEFAULTS.retryMaxSeconds);
  }
  if (typeof source.continueText === "string" && source.continueText.trim().length > 0) {
    result.continueText = source.continueText;
  }
  if (typeof source.afterCompactText === "string" && source.afterCompactText.trim().length > 0) {
    result.afterCompactText = source.afterCompactText;
  }
  if (Array.isArray(source.verifyCommands)) {
    result.verifyCommands = sanitizeVerifyCommands(source.verifyCommands);
  }
  if (typeof source.verifyMaxAttempts === "number" && Number.isFinite(source.verifyMaxAttempts)) {
    result.verifyMaxAttempts = clamp(
      Math.round(source.verifyMaxAttempts),
      1,
      VERIFY_MAX_ATTEMPTS_LIMIT,
      AUTONOMY_DEFAULTS.verifyMaxAttempts,
    );
  }
  if (typeof source.budgetUsd === "number" && Number.isFinite(source.budgetUsd)) {
    result.budgetUsd = clamp(
      Math.round(source.budgetUsd * 100) / 100,
      0,
      AUTONOMY_BUDGET_MAX_USD,
      AUTONOMY_DEFAULTS.budgetUsd,
    );
  }
  return result;
}

function readAllSessionOverrides(): Record<string, AutonomySessionOverrides> {
  try {
    const raw = localStorage.getItem(SESSION_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const result: Record<string, AutonomySessionOverrides> = {};
    for (const [sessionId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const overrides = sanitizeAutonomyOverrides(value);
      if (Object.keys(overrides).length > 0) result[sessionId] = overrides;
    }
    return result;
  } catch {
    return {};
  }
}

/** Переопределения настроек по сессиям (реактивно: диалог показывает пометку). */
export const sessionAutonomyOverrides = reactive<Record<string, AutonomySessionOverrides>>(
  readAllSessionOverrides(),
);

function persistSessionOverrides(): void {
  try {
    if (Object.keys(sessionAutonomyOverrides).length === 0) {
      localStorage.removeItem(SESSION_OVERRIDES_KEY);
    } else {
      localStorage.setItem(SESSION_OVERRIDES_KEY, JSON.stringify(sessionAutonomyOverrides));
    }
  } catch {
    // Хранилище недоступно: переопределения проживут до перезапуска.
  }
}

/** Порог сжатия для конкретной сессии: переопределение сессии важнее общей настройки. */
export function autonomyThresholdFor(sessionId: string): number {
  return sessionAutonomyOverrides[sessionId]?.thresholdPercent ?? autonomyThresholdPercent.value;
}

/** Сохраняет переопределения сессии; пустой набор снимает их. */
export function writeSessionAutonomyOverrides(
  sessionId: string,
  overrides: AutonomySessionOverrides,
): void {
  if (Object.keys(overrides).length === 0) {
    delete sessionAutonomyOverrides[sessionId];
  } else {
    sessionAutonomyOverrides[sessionId] = overrides;
  }
  persistSessionOverrides();
}

/** Забывает настройки сессии (удаление вкладки или «Сбросить к общим»). */
export function clearSessionAutonomyOverrides(sessionId: string): void {
  if (!(sessionId in sessionAutonomyOverrides)) return;
  delete sessionAutonomyOverrides[sessionId];
  persistSessionOverrides();
}
