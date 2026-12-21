import { call } from "./call";

/** Закрепленная вкладка общего рабочего пространства: список одинаков у
 *  окна на основной машине и у всех веб-клиентов. */
export interface WorkspaceTab {
  id: string;
  cwd: string;
  title: string;
}

/** Текущий список вкладок с хоста. */
export function workspaceTabs(): Promise<WorkspaceTab[]> {
  return call<WorkspaceTab[]>("workspace_tabs");
}

/** Добавляет (или обновляет) вкладку в общем списке: ее увидят все устройства. */
export function workspaceAddTab(tab: WorkspaceTab): Promise<WorkspaceTab[]> {
  return call<WorkspaceTab[]>("workspace_add_tab", { tab });
}

/** Убирает вкладку из общего списка: остальные устройства ее закроют. */
export function workspaceRemoveTab(sessionId: string): Promise<WorkspaceTab[]> {
  return call<WorkspaceTab[]>("workspace_remove_tab", { sessionId });
}

/** Меняет имя вкладки в общем списке. */
export function workspaceRenameTab(sessionId: string, title: string): Promise<WorkspaceTab[]> {
  return call<WorkspaceTab[]>("workspace_rename_tab", { sessionId, title });
}

/** Полная замена списка: переезд вкладок окна из старого localStorage. */
export function workspaceReplaceTabs(tabs: WorkspaceTab[]): Promise<WorkspaceTab[]> {
  return call<WorkspaceTab[]>("workspace_replace_tabs", { tabs });
}
