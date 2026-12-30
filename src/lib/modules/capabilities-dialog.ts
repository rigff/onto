// Открытый диалог возможностей сессии (B9): палитра, настройки, шапка.

import { ref } from "vue";

export const capabilitiesDialogTabId = ref<string | null>(null);

export function openCapabilitiesDialog(tabId: string): void {
  capabilitiesDialogTabId.value = tabId;
}

export function closeCapabilitiesDialog(): void {
  capabilitiesDialogTabId.value = null;
}
