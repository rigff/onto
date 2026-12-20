// Настройки отображения статус-бара сессии.

import { ref } from "vue";

const SHOW_COST_STORAGE_KEY = "onto.show-turn-cost";

function loadShowCost(): boolean {
  try {
    return localStorage.getItem(SHOW_COST_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** Показывать ли ценник последнего хода; по умолчанию скрыт. */
export const showTurnCost = ref(loadShowCost());

export function setShowTurnCost(value: boolean): void {
  showTurnCost.value = value;
  try {
    localStorage.setItem(SHOW_COST_STORAGE_KEY, value ? "on" : "off");
  } catch {
    // Переполнение хранилища не критично: настройка проживет до перезапуска.
  }
}
