import { ref } from "vue";

/** Открыта ли вкладка настроек в полосе вкладок. */
export const settingsTabOpen = ref(false);
/** Показаны ли настройки сейчас (вместо активной сессии). */
export const settingsTabActive = ref(false);

/** Шестеренка в полосе вкладок: открыть настройки и перейти на них. */
export function openSettingsTab(): void {
  settingsTabOpen.value = true;
  settingsTabActive.value = true;
}

export function activateSettingsTab(): void {
  settingsTabActive.value = true;
}

/** Переход на вкладку сессии прячет настройки, но не закрывает их. */
export function deactivateSettingsTab(): void {
  settingsTabActive.value = false;
}

export function closeSettingsTab(): void {
  settingsTabOpen.value = false;
  settingsTabActive.value = false;
}
