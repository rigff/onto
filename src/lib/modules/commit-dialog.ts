// Открытый диалог коммита: общий для кнопки в поповере ветки и палитры команд.

import { ref } from "vue";

export const commitDialogTabId = ref<string | null>(null);

export function openCommitDialog(tabId: string): void {
  commitDialogTabId.value = tabId;
}

export function closeCommitDialog(): void {
  commitDialogTabId.value = null;
}
