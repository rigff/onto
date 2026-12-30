// Удаленные worktree: их сессии остаются в транскриптах, но в списке
// недавних не показываются - папки на диске больше нет, группа в сайдбаре
// с несуществующим каталогом не нужна.

const STORAGE_KEY = "onto.worktrees-removed";
const MAX_REMOVED = 50;

/** Путь папки для сравнения: прямые слеши и нижний регистр диска Windows. */
export function normalizeFolderPath(path: string): string {
  const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(slashed) ? slashed.toLowerCase() : slashed;
}

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function persist(paths: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(paths));
  } catch {
    // Переполнение хранилища не критично: список недавних просто покажет сессии.
  }
}

export function markWorktreeRemoved(path: string): void {
  const wanted = normalizeFolderPath(path);
  if (!wanted) return;
  const rest = load().filter((item) => item !== wanted);
  rest.push(wanted);
  persist(rest.slice(-MAX_REMOVED));
}

export function isRemovedWorktreePath(path: string): boolean {
  const wanted = normalizeFolderPath(path);
  return wanted.length > 0 && load().includes(wanted);
}

/** Папка снова на месте (восстановили worktree): сессии опять показываем. */
export function clearRemovedWorktreePath(path: string): void {
  const wanted = normalizeFolderPath(path);
  if (!wanted) return;
  const current = load();
  const rest = current.filter((item) => item !== wanted);
  if (rest.length !== current.length) persist(rest);
}
