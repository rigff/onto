// Последняя выбранная модель каждой сессии: переживает перезапуск окна.
// Вкладки и сессии из сайдбара поднимаются со своей моделью, а не с моделью
// по умолчанию.

import { findModelOption } from "./models";

const STORAGE_KEY = "onto.session-models";

let remembered = loadRemembered();

export interface RememberedModel {
  /** Значение выбора из каталога ("flash", "pro", "default"). */
  value: string;
  /** Реальное имя модели, если каталог уже знает этот выбор. */
  resolvedModel?: string;
}

/** Запоминает выбор модели для сессии на будущие запуски. */
export function rememberSessionModel(sessionId: string, value: string): void {
  if (!value) return;
  remembered[sessionId] = value;
  persist();
}

/** Убирает запись удаленной сессии, чтобы карта не копилась. */
export function forgetSessionModel(sessionId: string): void {
  if (!(sessionId in remembered)) return;
  delete remembered[sessionId];
  persist();
}

/** Сохраненная модель сессии для восстановления вкладки. */
export function rememberedSessionModel(sessionId: string): RememberedModel | null {
  const value = remembered[sessionId];
  if (!value) return null;
  return { value, resolvedModel: findModelOption(value)?.resolvedModel };
}

function loadRemembered(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const result: Record<string, string> = {};
    for (const [sessionId, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "string" && value.length > 0) result[sessionId] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(remembered));
  } catch {
    // Переполнение хранилища не критично: модель не запомнится до перезапуска.
  }
}
