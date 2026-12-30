// Открытый диалог памяти проекта (B7): общий для палитры команд и настроек.

import { ref } from "vue";

export interface ProjectMemoryDialogTarget {
  cwd: string;
  /** Вкладка сессии для выжимки решений; нет - только редактор файлов. */
  tabId?: string;
}

export const projectMemoryDialogTarget = ref<ProjectMemoryDialogTarget | null>(null);

export function openProjectMemoryDialog(target: ProjectMemoryDialogTarget): void {
  projectMemoryDialogTarget.value = target;
}

export function closeProjectMemoryDialog(): void {
  projectMemoryDialogTarget.value = null;
}
