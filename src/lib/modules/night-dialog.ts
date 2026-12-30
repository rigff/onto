// Открытый диалог ночной смены (B10): палитра и диалог автопилота.

import { ref } from "vue";

export const nightDialogTabId = ref<string | null>(null);

export function openNightDialog(tabId: string): void {
  nightDialogTabId.value = tabId;
}

export function closeNightDialog(): void {
  nightDialogTabId.value = null;
}
