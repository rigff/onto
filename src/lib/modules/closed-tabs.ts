// Недавно закрытые вкладки: Ctrl+Shift+T возвращает последнюю, как в браузере.
// Храним только снимок для открытия: черновики и история закрытия чистятся
// штатно, а закрепленный статус возвращается обратно.

export interface ClosedTabSnapshot {
  id: string;
  cwd: string;
  title: string;
  pinned: boolean;
}

const MAX_CLOSED_TABS = 10;
const closedTabs: ClosedTabSnapshot[] = [];

/** Запоминает закрытую вкладку последней; повторный id не дублируется. */
export function rememberClosedTab(snapshot: ClosedTabSnapshot): void {
  const existingIndex = closedTabs.findIndex((item) => item.id === snapshot.id);
  if (existingIndex >= 0) closedTabs.splice(existingIndex, 1);
  closedTabs.push({ ...snapshot });
  if (closedTabs.length > MAX_CLOSED_TABS) closedTabs.shift();
}

/** Достает последнюю закрытую вкладку (или null, если закрытых не было). */
export function takeClosedTab(): ClosedTabSnapshot | null {
  return closedTabs.pop() ?? null;
}

/** Удаленная с диска сессия не должна возвращаться по Ctrl+Shift+T. */
export function forgetClosedTab(id: string): void {
  const index = closedTabs.findIndex((item) => item.id === id);
  if (index >= 0) closedTabs.splice(index, 1);
}
