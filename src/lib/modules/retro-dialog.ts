// Открытый диалог ретро смены (B13): общий для поповера автопилота и палитры.

import { ref } from "vue";

export const retroDialogTabId = ref<string | null>(null);

export function openRetroDialog(tabId: string): void {
  retroDialogTabId.value = tabId;
}

export function closeRetroDialog(): void {
  retroDialogTabId.value = null;
}
