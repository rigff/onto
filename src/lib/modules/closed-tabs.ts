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

/** Последняя закрытая вкладка без извлечения: для подсказки палитры. */
export function lastClosedTab(): ClosedTabSnapshot | null {
  return closedTabs[closedTabs.length - 1] ?? null;
}

/** Удаленная с диска сессия не должна возвращаться по Ctrl+Shift+T. */
export function forgetClosedTab(id: string): void {
  const index = closedTabs.findIndex((item) => item.id === id);
  if (index >= 0) closedTabs.splice(index, 1);
}

/** Закрытые вкладки удаленной папки worktree тоже не возвращаются. */
export function forgetClosedTabsInFolder(folder: string): void {
  const wanted = normalizeFolder(folder);
  for (let index = closedTabs.length - 1; index >= 0; index -= 1) {
    const cwd = closedTabs[index]?.cwd ?? "";
    if (normalizeFolder(cwd) === wanted) closedTabs.splice(index, 1);
  }
}

// Закрытые вкладки хранятся без нормализации пути: сравниваем здесь.
function normalizeFolder(cwd: string): string {
  const slashed = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(slashed) ? slashed.toLowerCase() : slashed;
}
