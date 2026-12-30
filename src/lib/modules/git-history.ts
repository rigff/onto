// История коммитов и ветки репозитория для поповера ветки: чтение лога
// и веток, diff коммита, переключение, создание, переименование и удаление.

import { runShellCommand, type ShellCommandResult } from "../api/shell";
import { diffStats, parseCommitUnifiedDiff, type DiffLine, type DiffStats } from "./diff";
import { describeGitOutput, gitFailureText } from "./git-errors";
import { refreshGitStatus } from "./session-git";

export type GitCommitTypeKind = "feat" | "fix" | "perf" | "other";

export type GitRefKind = "branch" | "remote" | "tag";

export interface GitRef {
  name: string;
  kind: GitRefKind;
}

export interface GitCommit {
  /** Короткий хеш для показа (7 символов). */
  shortHash: string;
  /** Полный хеш для копирования и git show. */
  hash: string;
  /** День коммита YYYY-MM-DD. */
  date: string;
  /** ISO-дата с временем для атрибута time. */
  isoDate: string;
  author: string;
  /** Тема коммита без conventional-префикса. */
  subject: string;
  /** Conventional-тип (feat, fix...) или "commit" для свободной темы. */
  type: string;
  typeKind: GitCommitTypeKind;
  /** Инициалы автора для аватара. */
  initials: string;
  /** Полные хеши родителей (для графа веток). */
  parents: string[];
  /** Метки локальных веток, удаленных веток и тегов на коммите. */
  refs: GitRef[];
  /** Коммит - вершина HEAD текущей ветки. */
  head: boolean;
}

export interface GitBranch {
  name: string;
  current: boolean;
  upstream: string;
  ahead: number;
  behind: number;
  date: string;
  subject: string;
  /** Папка worktree, в котором ветка уже выбрана (пусто, если ветка свободна). */
  worktreePath: string;
}

export interface GitCommitDiff {
  lines: DiffLine[];
  stats: DiffStats;
}

/** Сколько коммитов читаем за раз: первая страница закрывает историю
 *  обычного проекта целиком, дальше - по кнопке «Показать ещё». */
export const GIT_HISTORY_PAGE_SIZE = 100;
const MAX_DIFF_CHARS = 120_000;

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function gitFailure(result: { stdout: string; stderr: string }, fallback: string): Error {
  return new Error(gitFailureText(result, fallback));
}

function parseTrack(track: string): { ahead: number; behind: number } {
  const ahead = /ahead (\d+)/.exec(track);
  const behind = /behind (\d+)/.exec(track);
  return {
    ahead: ahead?.[1] ? Number(ahead[1]) : 0,
    behind: behind?.[1] ? Number(behind[1]) : 0,
  };
}

const CONVENTIONAL_PREFIX = /^([a-zA-Z]+)(?:\([^)]*\))?!?:\s*/;
const CONVENTIONAL_TYPES = new Set([
  "feat",
  "fix",
  "perf",
  "chore",
  "docs",
  "refactor",
  "test",
  "style",
  "build",
  "ci",
  "revert",
]);

function commitTypeFor(subject: string): { type: string; subject: string } {
  const match = CONVENTIONAL_PREFIX.exec(subject);
  const type = match?.[1]?.toLowerCase() ?? "";
  if (type && CONVENTIONAL_TYPES.has(type)) {
    return { type, subject: subject.slice(match?.[0].length ?? 0) };
  }
  return { type: "commit", subject };
}

function commitTypeKind(type: string): GitCommitTypeKind {
  if (type === "feat") return "feat";
  if (type === "fix") return "fix";
  if (type === "perf") return "perf";
  return "other";
}

function authorInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

/** Разбирает декорации --decorate=full: HEAD, локальные ветки, remote и теги. */
function parseDecorations(raw: string): { refs: GitRef[]; head: boolean } {
  const refs: GitRef[] = [];
  let head = false;
  for (const part of raw.split(",").map((item) => item.trim()).filter(Boolean)) {
    if (part.includes(" -> ")) {
      const [left, right] = part.split(" -> ");
      if (left === "HEAD" && right?.startsWith("refs/heads/")) {
        head = true;
        refs.push({ name: right.slice("refs/heads/".length), kind: "branch" });
      }
      continue;
    }
    if (part === "HEAD") {
      head = true;
      continue;
    }
    if (part.startsWith("tag: ")) {
      refs.push({ name: part.slice("tag: ".length).replace(/^refs\/tags\//, ""), kind: "tag" });
      continue;
    }
    if (part.startsWith("refs/heads/")) {
      refs.push({ name: part.slice("refs/heads/".length), kind: "branch" });
      continue;
    }
    if (part.startsWith("refs/remotes/")) {
      const name = part.slice("refs/remotes/".length);
      if (!name.endsWith("/HEAD")) refs.push({ name, kind: "remote" });
    }
  }
  const seen = new Set<string>();
  const unique = refs.filter((ref) => {
    const key = `${ref.kind}:${ref.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { refs: unique, head };
}

const LOG_FORMAT =
  "--date=short --format=%h%x09%H%x09%ad%x09%aI%x09%an%x09%D%x09%P%x09%s";

function parseGitLog(stdout: string): GitCommit[] {
  return stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line): GitCommit | null => {
      const [
        shortHash = "",
        hash = "",
        date = "",
        isoDate = "",
        author = "",
        decorations = "",
        parentsRaw = "",
        ...subjectParts
      ] = line.split("\t");
      if (!shortHash || !hash) return null;
      const parsed = commitTypeFor(subjectParts.join("\t"));
      const parsedRefs = parseDecorations(decorations);
      return {
        shortHash,
        hash,
        date,
        isoDate: isoDate || date,
        author,
        subject: parsed.subject,
        type: parsed.type,
        typeKind: commitTypeKind(parsed.type),
        initials: authorInitials(author),
        parents: parentsRaw.split(" ").filter(Boolean),
        refs: parsedRefs.refs,
        head: parsedRefs.head,
      };
    })
    .filter((commit): commit is GitCommit => commit !== null);
}

function isMissingHistory(stderr: string): boolean {
  return /does not have any commits yet|bad default revision|unknown revision/i.test(stderr);
}

/** Коммиты всех веток от новых к старым (для графа и журнала): страница
 *  размером limit начиная со skip-го коммита в порядке --topo-order.
 *  С запросом ищет по сообщению (--grep) и по префиксу хеша. */
export async function readGitLog(
  cwd: string,
  limit = GIT_HISTORY_PAGE_SIZE,
  skip = 0,
  query = "",
): Promise<GitCommit[]> {
  const search = query.trim();
  if (!search) {
    const result = await runShellCommand(
      cwd,
      `git log --all --topo-order --decorate=full --skip=${skip} -n ${limit} ${LOG_FORMAT}`,
    );
    // В репозитории без первого коммита истории еще нет.
    if (result.exitCode !== 0) {
      if (isMissingHistory(result.stderr)) return [];
      throw gitFailure(result, "Не удалось прочитать историю коммитов");
    }
    return parseGitLog(result.stdout);
  }
  const grepResult = await runShellCommand(
    cwd,
    `git log --all --topo-order --decorate=full --skip=${skip} -n ${limit} -i --fixed-strings --grep=${shellQuote(search)} ${LOG_FORMAT}`,
  );
  if (grepResult.exitCode !== 0) {
    if (isMissingHistory(grepResult.stderr)) return [];
    throw gitFailure(grepResult, "Не удалось найти коммиты");
  }
  let commits = parseGitLog(grepResult.stdout);
  if (skip === 0 && /^[0-9a-f]{4,40}$/i.test(search)) {
    const byHash = await runShellCommand(
      cwd,
      `git log --decorate=full -n 1 ${shellQuote(search)} ${LOG_FORMAT}`,
    );
    if (byHash.exitCode === 0) {
      const found = parseGitLog(byHash.stdout).filter(
        (commit) => !commits.some((existing) => existing.hash === commit.hash),
      );
      commits = [...found, ...commits];
    }
  }
  return commits;
}

/** Всего коммитов во всех ветках: для статуса «N из M» и кнопки «Показать ещё». */
export async function readGitCommitCount(cwd: string): Promise<number> {
  const result = await runShellCommand(cwd, "git rev-list --all --count");
  if (result.exitCode !== 0) return 0;
  const count = Number(result.stdout.trim());
  return Number.isFinite(count) && count > 0 ? count : 0;
}

/** Ветки, выбранные в worktree: имя ветки -> папка worktree. */
async function readWorktreeCheckouts(cwd: string): Promise<Map<string, string>> {
  const result = await runShellCommand(cwd, "git worktree list --porcelain");
  const checkouts = new Map<string, string>();
  if (result.exitCode !== 0) return checkouts;
  let path = "";
  for (const raw of result.stdout.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("worktree ")) {
      path = line.slice("worktree ".length);
    } else if (line.startsWith("branch ") && path) {
      const ref = line.slice("branch ".length);
      if (ref.startsWith("refs/heads/")) checkouts.set(ref.slice("refs/heads/".length), path);
    } else if (!line) {
      path = "";
    }
  }
  return checkouts;
}

/** Локальные ветки репозитория: текущая первой, остальные по свежести. */
export async function readGitBranches(cwd: string): Promise<GitBranch[]> {
  const format =
    "%(HEAD)%09%(refname:short)%09%(upstream:short)%09%(upstream:track,nobracket)%09%(committerdate:short)%09%(subject)";
  const [result, checkouts] = await Promise.all([
    runShellCommand(
      cwd,
      `git for-each-ref --sort=-committerdate --format=${shellQuote(format)} refs/heads`,
    ),
    readWorktreeCheckouts(cwd),
  ]);
  if (result.exitCode !== 0) throw gitFailure(result, "Не удалось прочитать ветки");
  const branches = result.stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line): GitBranch | null => {
      const [head = "", name = "", upstream = "", track = "", date = "", ...subject] = line.split("\t");
      if (!name) return null;
      const counts = parseTrack(track);
      return {
        name,
        current: head.trim() === "*",
        upstream: track === "gone" ? "" : upstream,
        ahead: counts.ahead,
        behind: counts.behind,
        date,
        subject: subject.join("\t"),
        worktreePath: checkouts.get(name) ?? "",
      };
    })
    .filter((branch): branch is GitBranch => branch !== null);
  return branches.sort((left, right) => Number(right.current) - Number(left.current));
}

/** Diff коммита (git show) в строки DiffView с заголовками файлов. */
export async function readGitCommitDiff(cwd: string, commit: GitCommit): Promise<GitCommitDiff> {
  const result = await runShellCommand(cwd, `git show --no-color --format= ${shellQuote(commit.hash)}`);
  if (result.exitCode !== 0) throw gitFailure(result, "Не удалось открыть коммит");
  const output = result.stdout.replace(/\r\n/g, "\n");
  const lines = parseCommitUnifiedDiff(output.slice(0, MAX_DIFF_CHARS));
  return { lines, stats: diffStats(lines) };
}

function switchGitFailure(branch: string, result: ShellCommandResult): string {
  const raw = (result.stderr.trim() || result.stdout.trim()).replace(/\r\n/g, "\n");
  const mapped = describeGitOutput(raw);
  if (mapped) return mapped;
  const detail = raw.slice(0, 300);
  return detail
    ? `Не удалось переключиться на ветку ${branch}: ${detail}`
    : `Не удалось переключиться на ветку ${branch}`;
}

export async function switchGitBranch(cwd: string, branch: string): Promise<string> {
  // Папки удаленных worktree не должны держать ветку: убираем их записи до переключения.
  await runShellCommand(cwd, "git worktree prune");
  const result = await runShellCommand(cwd, `git switch ${shellQuote(branch)}`);
  if (result.exitCode !== 0) throw new Error(switchGitFailure(branch, result));
  await refreshGitStatus(cwd);
  return `Ветка ${branch} выбрана`;
}

export async function createGitBranch(cwd: string, name: string): Promise<string> {
  const branch = name.trim();
  if (!branch) throw new Error("Введите имя ветки");
  const result = await runShellCommand(cwd, `git switch -c ${shellQuote(branch)}`);
  if (result.exitCode !== 0) throw gitFailure(result, "Не удалось создать ветку");
  await refreshGitStatus(cwd);
  return `Ветка ${branch} создана`;
}

export async function renameGitBranch(cwd: string, name: string): Promise<string> {
  const next = name.trim();
  if (!next) throw new Error("Введите новое имя ветки");
  const result = await runShellCommand(cwd, `git branch -m ${shellQuote(next)}`);
  if (result.exitCode !== 0) throw gitFailure(result, "Не удалось переименовать ветку");
  await refreshGitStatus(cwd);
  return `Ветка переименована в ${next}`;
}

export interface GitDeleteBranchOptions {
  /** Удалить ветку даже с несмерженными коммитами (git branch -D). */
  force?: boolean;
  /** Имя remote: удалить ветку и на нем (git push --delete). */
  remote?: string;
}

export async function deleteGitBranch(
  cwd: string,
  branch: string,
  options: GitDeleteBranchOptions = {},
): Promise<string> {
  const name = branch.trim();
  if (!name) throw new Error("Не указана ветка");
  const flag = options.force ? "-D" : "-d";
  const local = await runShellCommand(cwd, `git branch ${flag} ${shellQuote(name)}`);
  if (local.exitCode !== 0) throw new Error(gitFailureText(local, `Не удалось удалить ветку ${name}`));
  const remote = options.remote?.trim();
  if (remote) {
    const remoteResult = await runShellCommand(
      cwd,
      `git push ${shellQuote(remote)} --delete ${shellQuote(name)}`,
    );
    if (remoteResult.exitCode !== 0) {
      await refreshGitStatus(cwd);
      const detail = gitFailureText(remoteResult, "remote не принял удаление");
      throw new Error(`Ветка ${name} удалена локально, но не на ${remote}: ${detail}`);
    }
  }
  await refreshGitStatus(cwd);
  if (remote) return `Ветка ${name} удалена локально и на ${remote}`;
  return `Ветка ${name} удалена`;
}

export async function createGitTag(cwd: string, hash: string, name: string): Promise<string> {
  const tag = name.trim();
  if (!tag) throw new Error("Введите имя тега");
  const result = await runShellCommand(cwd, `git tag ${shellQuote(tag)} ${shellQuote(hash)}`);
  if (result.exitCode !== 0) throw gitFailure(result, "Не удалось создать тег");
  return `Тег ${tag} создан`;
}
