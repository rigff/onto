// Worktree на сессию (B5): своя ветка и папка рядом с репозиторием, чтобы
// две сессии в одной папке не правили одни файлы. Git-команды выполняет хост
// через run_shell_command (работает и в вебе), привязка - в localStorage.

import { reactive } from "vue";

import { runShellCommand, type ShellCommandResult } from "../api/shell";
import { gitFailureText } from "./git-errors";
import {
  clearRemovedWorktreePath,
  markWorktreeRemoved,
} from "./removed-worktrees";
import { refreshGitStatus } from "./session-git";
import { createSession } from "./session-manager";
import { focusComposer } from "./ui-focus";

const STORAGE_KEY = "onto.worktrees";

export interface WorktreeRecord {
  /** Папка worktree (абсолютный путь, прямые слеши). */
  path: string;
  repoRoot: string;
  branch: string;
  /** Ветка основной папки, от которой создан worktree. */
  baseBranch: string;
  createdAtMs: number;
}

export interface WorktreeStatus {
  pathExists: boolean;
  dirtyCount: number;
  /** Коммитов в ветке worktree, которых нет в базовой ветке. */
  aheadCount: number;
  /** Ветка, реально выбранная в папке worktree (пусто, если откреплен HEAD). */
  actualBranch: string;
  /** Ветка, выбранная сейчас в основной папке. */
  repoBranch: string;
  repoDirtyCount: number;
}

interface RepoInfo {
  root: string;
  branch: string;
}

function normalizePath(path: string): string {
  const slashed = path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(slashed) ? slashed.toLowerCase() : slashed;
}

function loadWorktrees(): Record<string, WorktreeRecord> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const result: Record<string, WorktreeRecord> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const source = value as Record<string, unknown>;
      if (
        typeof source.path === "string" &&
        typeof source.repoRoot === "string" &&
        typeof source.branch === "string" &&
        typeof source.baseBranch === "string"
      ) {
        result[key || normalizePath(source.path)] = {
          path: source.path,
          repoRoot: source.repoRoot,
          branch: source.branch,
          baseBranch: source.baseBranch,
          createdAtMs: typeof source.createdAtMs === "number" ? source.createdAtMs : Date.now(),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

/** Записи worktree по нормализованному пути (реактивно для UI). */
export const worktrees = reactive<Record<string, WorktreeRecord>>(loadWorktrees());

function persist(): void {
  try {
    if (Object.keys(worktrees).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(worktrees));
  } catch {
    // Хранилище недоступно: запись проживет до перезапуска.
  }
}

export function worktreeFor(cwd: string): WorktreeRecord | null {
  return worktrees[normalizePath(cwd)] ?? null;
}

interface GitWorktreeEntry {
  path: string;
  branch: string;
}

async function readGitWorktreeEntries(cwd: string): Promise<GitWorktreeEntry[]> {
  const result = await runShellCommand(cwd, "git worktree list --porcelain");
  if (result.exitCode !== 0) return [];
  const entries: GitWorktreeEntry[] = [];
  let current: GitWorktreeEntry | null = null;
  for (const raw of result.stdout.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("worktree ")) {
      if (current) entries.push(current);
      current = { path: line.slice("worktree ".length), branch: "" };
    } else if (line.startsWith("branch ") && current) {
      const ref = line.slice("branch ".length);
      if (ref.startsWith("refs/heads/")) current.branch = ref.slice("refs/heads/".length);
    } else if (!line && current) {
      entries.push(current);
      current = null;
    }
  }
  if (current) entries.push(current);
  return entries;
}

/**
 * Запись worktree для папки сессии: из localStorage, а если ее там нет
 * (сессия открыта на другом устройстве), выводится из самого git. Для
 * сохраненной записи ветку сверяем с фактом отдельно (WorktreeStatus).
 */
export async function detectWorktreeRecord(cwd: string): Promise<WorktreeRecord | null> {
  const stored = worktreeFor(cwd);
  const top = await runShellCommand(cwd, "git rev-parse --show-toplevel");
  if (top.exitCode !== 0) return stored;
  const root = normalizePath(top.stdout.replace(/\r\n/g, "\n").split("\n")[0]?.trim() ?? "");
  if (!root) return stored;
  const entries = await readGitWorktreeEntries(cwd);
  const index = entries.findIndex((entry) => normalizePath(entry.path) === root);
  const main = entries[0];
  if (index <= 0 || !main) return stored;
  if (stored) return stored;
  return {
    path: entries[index]?.path ?? "",
    repoRoot: main.path,
    branch: entries[index]?.branch ?? "",
    baseBranch: "",
    createdAtMs: 0,
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function firstLine(text: string): string {
  return text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}

function countPorcelain(stdout: string): number {
  return stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0).length;
}

async function detectRepo(cwd: string): Promise<RepoInfo | null> {
  const top = await runShellCommand(cwd, "git rev-parse --show-toplevel");
  if (top.exitCode !== 0 || !top.stdout.trim()) return null;
  const root = top.stdout.trim().replace(/\r\n/g, "\n").split("\n")[0]?.trim() ?? "";
  if (!root) return null;
  const head = await runShellCommand(root, "git symbolic-ref --short HEAD");
  return { root, branch: head.exitCode === 0 ? head.stdout.trim() : "" };
}

function branchStamp(now = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function lastSegment(path: string): string {
  const parts = path.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] ?? "repo";
}

function parentPath(path: string): string {
  const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const index = slashed.lastIndexOf("/");
  if (index < 0) return "";
  return slashed.slice(0, index);
}

/** Создает ветку и папку worktree рядом с репозиторием от текущей ветки. */
export async function createWorktree(repoCwd: string): Promise<WorktreeRecord> {
  const repo = await detectRepo(repoCwd);
  if (!repo) {
    throw new Error("Папка не в git-репозитории: worktree создать не из чего");
  }
  if (!repo.branch) {
    throw new Error("В основной папке не выбрана ветка: переключитесь на ветку и повторите");
  }
  // Заодно подчищаем записи удаленных worktree, чтобы имена не конфликтовали.
  await runShellCommand(repo.root, "git worktree prune");
  const baseSlug = `wt-${branchStamp()}`;
  let attempt = 1;
  let failure = "";
  for (; attempt <= 4; attempt++) {
    const slug = attempt === 1 ? baseSlug : `${baseSlug}-${attempt}`;
    const branch = `onto/${slug}`;
    const parent = parentPath(repo.root);
    const folder = `${lastSegment(repo.root)}-${slug}`;
    const path = parent ? `${parent}/${folder}` : `/${folder}`;
    const added = await runShellCommand(
      repo.root,
      `git worktree add -b ${shellQuote(branch)} ${shellQuote(path)} ${shellQuote(repo.branch)}`,
    );
    if (added.exitCode === 0) {
      const record: WorktreeRecord = {
        path,
        repoRoot: repo.root,
        branch,
        baseBranch: repo.branch,
        createdAtMs: Date.now(),
      };
      worktrees[normalizePath(path)] = record;
      persist();
      return record;
    }
    failure = firstLine(added.stderr) || firstLine(added.stdout);
    if (!/already exists/i.test(failure)) break;
  }
  throw new Error(`Не удалось создать worktree${failure ? `: ${failure}` : ""}`);
}

/** Новая сессия в свежем worktree с фокусом в поле ввода. Пресет папки
 *  (модель, режим, автопилот) наследуется от исходной папки. */
export async function createWorktreeSession(cwd: string): Promise<void> {
  const record = await createWorktree(cwd);
  await createSession(record.path, { presetFrom: cwd });
  focusComposer();
}

function worktreeListed(list: ShellCommandResult, path: string): boolean {
  if (list.exitCode !== 0) return false;
  const wanted = normalizePath(path);
  return list.stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .some((line) => line.startsWith("worktree ") && normalizePath(line.slice("worktree ".length)) === wanted);
}

export async function readWorktreeStatus(record: WorktreeRecord): Promise<WorktreeStatus> {
  const list = await runShellCommand(record.repoRoot, "git worktree list --porcelain");
  const pathExists = worktreeListed(list, record.path);
  let dirtyCount = 0;
  let actualBranch = "";
  if (pathExists) {
    const dirty = await runShellCommand(record.path, "git status --porcelain=v1");
    dirtyCount = countPorcelain(dirty.stdout);
    const head = await runShellCommand(record.path, "git symbolic-ref --short HEAD");
    actualBranch = head.exitCode === 0 ? head.stdout.trim() : "";
  }
  const head = await runShellCommand(record.repoRoot, "git symbolic-ref --short HEAD");
  const repoBranch = head.exitCode === 0 ? head.stdout.trim() : "";
  // Без сохраненной базовой ветки (worktree открыт на другом устройстве)
  // сравниваем с веткой, выбранной в основной папке сейчас.
  const base = record.baseBranch || repoBranch || record.branch;
  const ahead = await runShellCommand(
    record.repoRoot,
    `git rev-list --count ${shellQuote(`${base}..${record.branch}`)}`,
  );
  const aheadCount = ahead.exitCode === 0 ? Number(ahead.stdout.trim()) || 0 : 0;
  const repoDirty = await runShellCommand(record.repoRoot, "git status --porcelain=v1");
  return {
    pathExists,
    dirtyCount,
    aheadCount,
    actualBranch,
    repoBranch,
    repoDirtyCount: countPorcelain(repoDirty.stdout),
  };
}

/** Ветка worktree разошлась с записью: в папке выбрали другую ветку. */
function branchDriftReason(record: WorktreeRecord, status: WorktreeStatus): string | null {
  if (!status.pathExists) return null;
  if (!status.actualBranch) {
    return "В worktree откреплен HEAD: переключитесь на ветку worktree и повторите";
  }
  if (status.actualBranch !== record.branch) {
    return `Worktree переключен на ветку ${status.actualBranch}: верните ветку ${record.branch}, чтобы продолжить`;
  }
  return null;
}

/** Причины, по которым слияние в базовую ветку сейчас недоступно. */
export function mergeBlockReason(record: WorktreeRecord, status: WorktreeStatus): string | null {
  if (!status.pathExists) return "Папка worktree не найдена: возможно, она уже удалена";
  const drift = branchDriftReason(record, status);
  if (drift) return drift;
  if (status.dirtyCount > 0) {
    return `В worktree есть незакоммиченные правки (${status.dirtyCount}): сначала закоммитьте их`;
  }
  if (status.aheadCount === 0) return "В ветке worktree нет новых коммитов: сливать нечего";
  if (status.repoDirtyCount > 0) {
    return `В основной папке есть незакоммиченные правки (${status.repoDirtyCount}): сначала закоммитьте их`;
  }
  if (!record.baseBranch) {
    if (!status.repoBranch) return "В основной папке не выбрана ветка: переключитесь на ветку и повторите";
  } else if (status.repoBranch !== record.baseBranch) {
    return `В основной папке сейчас ветка ${status.repoBranch || "не выбрана"}: переключитесь на ${record.baseBranch}`;
  }
  return null;
}

/** Причины, по которым worktree нельзя удалить без потери правок. */
export function removeBlockReason(record: WorktreeRecord, status: WorktreeStatus): string | null {
  if (status.pathExists && status.dirtyCount > 0) {
    return `В worktree есть незакоммиченные правки (${status.dirtyCount}): удаление сохранено от потери`;
  }
  if (status.pathExists && status.actualBranch !== record.branch) {
    return `Worktree переключен на ветку ${status.actualBranch || "не выбрана"}: верните ветку ${record.branch}, чтобы удалить его`;
  }
  return null;
}

/** Сливает ветку worktree в базовую ветку основной папки; при сбое откатывает merge. */
export async function mergeWorktree(record: WorktreeRecord): Promise<string> {
  const status = await readWorktreeStatus(record);
  const blocked = mergeBlockReason(record, status);
  if (blocked) throw new Error(blocked);
  const target = record.baseBranch || status.repoBranch;
  const merged = await runShellCommand(
    record.repoRoot,
    `git merge --no-edit ${shellQuote(record.branch)}`,
  );
  if (merged.exitCode !== 0) {
    await runShellCommand(record.repoRoot, "git merge --abort");
    throw new Error("Слияние не прошло без конфликтов: разрешите изменения вручную в основной папке");
  }
  return `Ветка ${record.branch} слита в ${target}`;
}

/** Забывает запись worktree по пути папки (саму папку не трогает). */
export function dropWorktreeRecord(path: string): void {
  const key = normalizePath(path);
  if (!(key in worktrees)) return;
  delete worktrees[key];
  persist();
}

/** Возвращает удаленную папку worktree из ветки: git worktree add. */
export async function restoreWorktreeFolder(record: WorktreeRecord): Promise<string> {
  const repoRoot = record.repoRoot.trim();
  const branch = record.branch.trim();
  if (!repoRoot) throw new Error("Неизвестна основная папка: worktree не восстановить");
  if (!branch) throw new Error("Неизвестна ветка worktree: восстановить нечем");
  const added = await runShellCommand(
    repoRoot,
    `git worktree add ${shellQuote(record.path)} ${shellQuote(branch)}`,
  );
  if (added.exitCode !== 0) {
    const output = `${added.stderr}\n${added.stdout}`;
    if (
      /not a valid branch|invalid reference|not a valid object name|unknown revision|bad revision/i.test(
        output,
      )
    ) {
      throw new Error(
        `Ветка ${branch} не найдена: папку worktree не восстановить, сессию можно только убрать из списка`,
      );
    }
    throw new Error(gitFailureText(added, "Не удалось восстановить worktree"));
  }
  clearRemovedWorktreePath(record.path);
  await refreshGitStatus(record.path);
  return `Worktree ${branch} восстановлен в ${record.path}`;
}

/** Убирает папку worktree (если она еще в списке git) и забывает запись;
 *  грязный worktree git удалять откажется. Ветку не трогает. */
export async function removeWorktreeFolder(repoRoot: string, path: string): Promise<void> {
  const list = await runShellCommand(repoRoot, "git worktree list --porcelain");
  if (worktreeListed(list, path)) {
    const removed = await runShellCommand(repoRoot, `git worktree remove ${shellQuote(path)}`);
    if (removed.exitCode !== 0) {
      throw new Error(gitFailureText(removed, "Не удалось удалить worktree"));
    }
  } else {
    await runShellCommand(repoRoot, "git worktree prune");
  }
  delete worktrees[normalizePath(path)];
  persist();
  markWorktreeRemoved(path);
}

/** Удаляет папку worktree и запись; ветку удаляет, только если она слита. */
export async function removeWorktree(record: WorktreeRecord): Promise<string> {
  const status = await readWorktreeStatus(record);
  const blocked = removeBlockReason(record, status);
  if (blocked) throw new Error(blocked);
  await removeWorktreeFolder(record.repoRoot, record.path);
  const deleted = await runShellCommand(
    record.repoRoot,
    `git branch -d ${shellQuote(record.branch)}`,
  );
  return deleted.exitCode === 0
    ? `Worktree удален, ветка ${record.branch} удалена`
    : `Worktree удален; ветка ${record.branch} осталась в репозитории (в ней есть несмерженные коммиты)`;
}
