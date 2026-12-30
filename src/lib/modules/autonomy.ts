// Автопилот для интерфейса: снимок состояния с бэкенда (общий для всех
// устройств), подписи статусов и распознавание текстов автопродолжения.
// Тексты-префиксы совпадают с константами src-tauri/src/autonomy.rs.

import { reactive, ref } from "vue";

import { autonomyAfterCompactText, autonomyContinueText } from "./autonomy-settings";
import type { AutonomyState } from "../types";

/** Вкладка, для которой открыт диалог запуска автопилота (общий для меню
 *  режимов и статус-бара, чтобы диалог жил в одном месте). */
export const autopilotDialogTabId = ref<string | null>(null);

export function openAutopilotDialog(tabId: string): void {
  autopilotDialogTabId.value = tabId;
}

export function closeAutopilotDialog(): void {
  autopilotDialogTabId.value = null;
}

export const AUTONOMY_CONTINUE_PREFIX = "Продолжай автономную работу по инструкции";
export const AUTONOMY_AFTER_COMPACT_PREFIX = "Контекст диалога сжат.";
/** Начало текста, которым автопилот возвращает упавшую проверку агенту. */
export const AUTONOMY_VERIFY_PREFIX = "Проверки после хода не прошли";

/** Текст автопилота, а не человека: в ленте рисуется чипом. Узнаем и
 *  стандартные начала, и настроенные пользователем тексты. */
export function isAutonomyContinueText(text: string): boolean {
  const trimmed = text.trimStart();
  if (
    trimmed.startsWith(AUTONOMY_CONTINUE_PREFIX) ||
    trimmed.startsWith(AUTONOMY_AFTER_COMPACT_PREFIX) ||
    trimmed.startsWith(AUTONOMY_VERIFY_PREFIX)
  ) {
    return true;
  }
  const continueText = autonomyContinueText.value.trim();
  const afterCompactText = autonomyAfterCompactText.value.trim();
  return (
    (continueText.length > 0 && trimmed.startsWith(continueText)) ||
    (afterCompactText.length > 0 && trimmed.startsWith(afterCompactText))
  );
}

/** Короткая подпись чипа: «продолжение», «контекст сжат» или «проверки не прошли». */
export function autonomyContinueLabel(text: string): string {
  const trimmed = text.trimStart();
  if (trimmed.startsWith(AUTONOMY_VERIFY_PREFIX)) return "проверки не прошли";
  const afterCompact = autonomyAfterCompactText.value.trim();
  if (
    trimmed.startsWith(AUTONOMY_AFTER_COMPACT_PREFIX) ||
    (afterCompact.length > 0 && trimmed.startsWith(afterCompact))
  ) {
    return "контекст сжат";
  }
  return "продолжение";
}

/** Автопилоты по id сессии: реактивно для чипа, вкладок и поповера. */
export const autonomyStates = reactive<Record<string, AutonomyState>>({});

/** Применяет снимок с бэкенда: удаленные записи убирает, остальные заменяет. */
export function setAutonomyStates(states: AutonomyState[]): void {
  const alive = new Set(states.map((state) => state.sessionId));
  for (const key of Object.keys(autonomyStates)) {
    if (!alive.has(key)) delete autonomyStates[key];
  }
  for (const state of states) autonomyStates[state.sessionId] = state;
}

export function autonomyOf(sessionId: string | null | undefined): AutonomyState | undefined {
  return sessionId ? autonomyStates[sessionId] : undefined;
}

export function isAutonomyActive(sessionId: string): boolean {
  return autonomyStates[sessionId]?.status === "active";
}

export function isAutonomyPresent(sessionId: string): boolean {
  return Boolean(autonomyStates[sessionId]);
}

/** Подпись статуса для поповера и подсказок. */
export function autonomyStatusText(state: AutonomyState): string {
  if (state.status === "active") {
    if (state.verifyRunning) return "Проверяю после хода";
    return state.failures > 0 ? "Ошибка ответа, повтор" : "Работает";
  }
  if (state.status === "finished") {
    if (state.reason === "done") return "Завершен: работа выполнена";
    if (state.reason === "budget") return "Завершен: бюджет исчерпан";
    return "Завершен: время вышло";
  }
  switch (state.reason) {
    case "api-errors":
      return "На паузе: ошибки API подряд";
    case "interrupted":
      return "На паузе: ход прерван";
    case "process-exited":
      return "На паузе: процесс сессии завершился";
    case "app-restart":
      return "На паузе после перезапуска приложения";
    case "verify-failed":
      return "На паузе: проверки после хода не прошли";
    case "timeout":
      return "Завершен: время вышло";
    default:
      return "На паузе";
  }
}

/** Уведомление в ленту при переходе состояния (только живой поток). */
export function autonomyTransitionNotice(
  previous: AutonomyState | undefined,
  next: AutonomyState | undefined,
  sessionId: string,
): string | null {
  if (!previous) return null;
  if (!next) return "Автопилот остановлен";
  if (previous.status === next.status) return null;
  if (next.status === "paused") {
    if (next.reason === "api-errors") return "Автопилот на паузе: слишком много ошибок API подряд";
    if (next.reason === "process-exited") return "Автопилот на паузе: процесс сессии завершился";
    if (next.reason === "app-restart") return "Автопилот на паузе после перезапуска приложения";
    if (next.reason === "verify-failed") return "Автопилот на паузе: проверки после хода не прошли";
    return "Автопилот на паузе";
  }
  if (next.status === "finished") {
    if (next.reason === "done") return "Автопилот завершен: работа выполнена";
    if (next.reason === "budget") return "Автопилот завершен: бюджет смены исчерпан";
    return "Автопилот завершен: время вышло";
  }
  if (next.status === "active" && previous.status !== "active") return "Автопилот продолжает работу";
  void sessionId;
  return null;
}

/** Остаток времени: «5 ч 12 мин», «42 мин», «меньше минуты». */
export function formatAutonomyRemaining(ms: number): string {
  if (ms <= 0) return "0 мин";
  const totalMinutes = Math.ceil(ms / 60000);
  if (totalMinutes <= 1) return "меньше минуты";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours} ч ${minutes} мин`;
  if (hours > 0) return `${hours} ч`;
  return `${minutes} мин`;
}

/** Дедлайн коротко: «до 01:22» или «до 26 дек., 01:22». */
export function formatAutonomyEnd(endAt: number, now = Date.now()): string {
  const date = new Date(endAt);
  const current = new Date(now);
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const sameDay =
    date.getDate() === current.getDate() &&
    date.getMonth() === current.getMonth() &&
    date.getFullYear() === current.getFullYear();
  if (sameDay) return `до ${time}`;
  const day = date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  return `до ${day}, ${time}`;
}

/** Сумма в долларах: центы, копеечные доли - до десятитысячных. */
export function formatUsd(amount: number | undefined): string {
  const value = amount !== undefined && Number.isFinite(amount) ? Math.max(0, amount) : 0;
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

/** «8 ч 0 мин» из миллисекунд для подсказки в диалоге запуска. */
export function formatAutonomyDuration(ms: number): string {
  const minutes = Math.round(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0 && rest > 0) return `${hours} ч ${rest} мин`;
  if (hours > 0) return `${hours} ч`;
  return `${rest} мин`;
}
