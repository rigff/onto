// Сворачиваемые сегменты страницы настроек: состояние открытости помнится между
// открытиями вкладки настроек и перезагрузками окна.

import { reactive } from "vue";

const STORAGE_KEY = "onto.settings-segments";

function loadClosed(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

/** Свернутые сегменты (по умолчанию все разделы открыты). */
const closedSegments = reactive(new Set<string>(loadClosed()));

function persist(): void {
  try {
    if (closedSegments.size === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify([...closedSegments]));
  } catch {
    // Хранилище недоступно: состояние проживет до перезапуска.
  }
}

export function isSettingsSegmentOpen(id: string): boolean {
  return !closedSegments.has(id);
}

export function toggleSettingsSegment(id: string): void {
  if (closedSegments.has(id)) closedSegments.delete(id);
  else closedSegments.add(id);
  persist();
}

/** Раскрывает сегмент (переход по якорю в шапке настроек). */
export function openSettingsSegment(id: string): void {
  if (closedSegments.delete(id)) persist();
}
