// Настройки визуала: пленочная фактура (тонкое зерно поверх интерфейса).

import { ref } from "vue";

const FILM_GRAIN_STORAGE_KEY = "onto.film-grain";

function loadFilmGrain(): boolean {
  try {
    return localStorage.getItem(FILM_GRAIN_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Пленочная фактура: едва заметное зерно поверх интерфейса; по умолчанию включена. */
export const filmGrainEnabled = ref(loadFilmGrain());

function applyFilmGrain(): void {
  document.documentElement.dataset.grain = filmGrainEnabled.value ? "on" : "off";
}

// Применяется при первой загрузке модуля (SettingsView импортирован из App).
applyFilmGrain();

export function setFilmGrainEnabled(value: boolean): void {
  filmGrainEnabled.value = value;
  try {
    localStorage.setItem(FILM_GRAIN_STORAGE_KEY, value ? "on" : "off");
  } catch {
    // Переполнение хранилища не критично: настройка проживет до перезапуска.
  }
  applyFilmGrain();
}
