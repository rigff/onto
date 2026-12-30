// Открытый диалог handoff-брифа (B8): общий для карточки задачи и палитры.

import { ref } from "vue";

export const handoffDialogTabId = ref<string | null>(null);

export function openHandoffDialog(tabId: string): void {
  handoffDialogTabId.value = tabId;
}

export function closeHandoffDialog(): void {
  handoffDialogTabId.value = null;
}
