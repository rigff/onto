// Git-состояние папки сессии: ветка, грязное состояние, измененные в сессии
// файлы, черновик сообщения коммита и сам коммит через run_shell_command.
// Работает и в окне, и в веб-клиенте: команду git выполняет хост.

import { reactive } from "vue";

import { runShellCommand } from "../api/shell";
import type { SessionTab } from "../types";
import { gitFailureText } from "./git-errors";
import { buildMessageFiles } from "./message-files";
import { NEW_SESSION_TITLE, UNTITLED_SESSION } from "./session-titles";

export type GitChangeKind = "added" | "modified" | "deleted" | "renamed" | "conflict" | "other";

/** Незавершенная операция git, которую можно продолжить или прервать. */
export type GitOperationKind = "merge" | "rebase" | "cherry-pick" | "revert";

export interface GitChangedFile {
  /** Путь от корня репозитория. */
  path: string;
  kind: GitChangeKind;
  /** Неотслеживаемый файл: для diff сравнивается с пустым. */
  untracked?: boolean;
}

export interface GitWorkspaceStatus {
  isRepo: boolean;
  /** Имя ветки (HEAD при отделенном указателе). */
  branch: string;
  /** Подкаталог сессии от корня репозитория с завершающим слешем (пусто в корне). */
  repoPrefix: string;
  /** Сколько файлов изменено в рабочем дереве. */
  dirtyCount: number;
  /** Измененные файлы путями от корня репозитория. */
  files: string[];
  /** Те же файлы с видом изменения (создан, изменен, удален...). */
  changes: GitChangedFile[];
  /** Ветка слежения (origin/main), если настроена. */
  upstream: string;
  /** Коммитов впереди upstream. */
  ahead: number;
  /** Коммитов позади upstream. */
  behind: number;
  /** Идет merge/rebase/cherry-pick/revert: панель предложит продолжить или прервать. */
  operation: GitOperationKind | null;
}

const CHANGE_KIND_LABELS: Record<GitChangeKind, string> = {
  added: "создано",
  modified: "изменено",
  deleted: "удалено",
  renamed: "переименовано",
  conflict: "конфликт",
  other: "прочее",
};

const CHANGE_KIND_SHORT_LABELS: Record<GitChangeKind, string> = {
  added: "создан",
  modified: "изменен",
  deleted: "удален",
  renamed: "переименован",
  conflict: "конфликт",
  other: "прочее",
};

/** Вид изменения по двум буквам кода git status. */
export function gitChangeKind(status: string): GitChangeKind {
  const x = status[0] ?? " ";
  const y = status[1] ?? " ";
  if (x === "?" || y === "?") return "added";
  if (x === "U" || y === "U" || (x === y && (x === "A" || x === "D" || x === "M" || x === "R"))) {
    return "conflict";
  }
  if (x === "D" || y === "D") return "deleted";
  if (x === "R" || y === "R") return "renamed";
  if (x === "A" || y === "A" || x === "C" || y === "C") return "added";
  if (x === "M" || y === "M" || x === "T" || y === "T") return "modified";
  return "other";
}

export interface GitChangeBreakdownPart {
  kind: GitChangeKind;
  label: string;
  count: number;
}

/** Разбивка изменений по видам для цветных чипов: создано, изменено, удалено... */
export function gitChangeBreakdownParts(changes: readonly GitChangedFile[]): GitChangeBreakdownPart[] {
  const order: GitChangeKind[] = ["added", "modified", "deleted", "renamed", "conflict", "other"];
  const counts = new Map<GitChangeKind, number>();
  for (const change of changes) counts.set(change.kind, (counts.get(change.kind) ?? 0) + 1);
  return order
    .filter((kind) => counts.has(kind))
    .map((kind) => ({ kind, label: CHANGE_KIND_LABELS[kind], count: counts.get(kind) ?? 0 }));
}

/** Разбивка изменений по видам строкой: «создано: 2 · изменено: 1». */
export function gitChangeBreakdown(changes: readonly GitChangedFile[]): string {
  return gitChangeBreakdownParts(changes)
    .map((part) => `${part.label}: ${part.count}`)
    .join(" · ");
}

export function gitChangeKindShortLabel(kind: GitChangeKind): string {
  return CHANGE_KIND_SHORT_LABELS[kind];
}

export interface SessionCommitFile {
  key: string;
  /** Путь относительно папки сессии (как показывает блок файлов). */
  path: string;
  /** Вид изменения в рабочем дереве (создан, изменен, удален...) для подписи в диалоге. */
  kind?: GitChangeKind;
}

export interface CommitOutcome {
  summary: string;
  hash: string | null;
}

const STATUS_COMMAND =
  "printf '%s\\n' \"$(git rev-parse --show-prefix)\" && git status --porcelain=v1 -b -z --untracked-files=normal";

const NOT_REPO: GitWorkspaceStatus = {
  isRepo: false,
  branch: "",
  repoPrefix: "",
  dirtyCount: 0,
  files: [],
  changes: [],
  upstream: "",
  ahead: 0,
  behind: 0,
  operation: null,
};

const OPERATION_COMMAND =
  'for f in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD; do p=$(git rev-parse --git-path "$f"); [ -f "$p" ] && echo "$f"; done; for d in rebase-merge rebase-apply; do p=$(git rev-parse --git-path "$d"); [ -d "$p" ] && echo "rebase"; done; true';

/** Вид незавершенной операции по маркерам в .git (MERGE_HEAD, rebase-*...). */
export function parseGitOperation(stdout: string): GitOperationKind | null {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes("rebase")) return "rebase";
  if (lines.includes("MERGE_HEAD")) return "merge";
  if (lines.includes("CHERRY_PICK_HEAD")) return "cherry-pick";
  if (lines.includes("REVERT_HEAD")) return "revert";
  return null;
}

interface BranchHeaderInfo {
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
}

function parseBranchHeader(field: string): BranchHeaderInfo {
  const rest = field.slice(3).trim();
  if (rest.startsWith("No commits yet on ")) {
    return { branch: rest.slice("No commits yet on ".length).trim(), upstream: "", ahead: 0, behind: 0 };
  }
  if (rest.startsWith("HEAD (no branch)")) {
    return { branch: "HEAD", upstream: "", ahead: 0, behind: 0 };
  }
  const dots = rest.indexOf("...");
  const name = dots >= 0 ? rest.slice(0, dots) : rest;
  const info: BranchHeaderInfo = {
    branch: name.split(" ")[0] ?? name,
    upstream: "",
    ahead: 0,
    behind: 0,
  };
  if (dots < 0) return info;
  const after = rest.slice(dots + 3);
  const trackMatch = /\[([^\]]+)\]/.exec(after);
  const upstreamPart = trackMatch ? after.slice(0, trackMatch.index) : after;
  const track = trackMatch?.[1] ?? "";
  if (track === "gone") return info;
  info.upstream = upstreamPart.split(" ")[0] ?? upstreamPart.trim();
  const ahead = /ahead (\d+)/.exec(track);
  const behind = /behind (\d+)/.exec(track);
  info.ahead = ahead?.[1] ? Number(ahead[1]) : 0;
  info.behind = behind?.[1] ? Number(behind[1]) : 0;
  return info;
}

/** Разбор вывода `git rev-parse --show-prefix` и `git status --porcelain -z`. */
export function parseGitStatusOutput(output: string): GitWorkspaceStatus {
  const newline = output.indexOf("\n");
  const rawPrefix = (newline >= 0 ? output.slice(0, newline) : "").trim().replace(/\\/g, "/");
  const repoPrefix = rawPrefix && !rawPrefix.endsWith("/") ? `${rawPrefix}/` : rawPrefix;
  const fields = (newline >= 0 ? output.slice(newline + 1) : "").split("\0");
  let header: BranchHeaderInfo = { branch: "", upstream: "", ahead: 0, behind: 0 };
  const files: string[] = [];
  const changes: GitChangedFile[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? "";
    if (!field) continue;
    if (field.startsWith("## ")) {
      header = parseBranchHeader(field);
      continue;
    }
    const status = field.slice(0, 2);
    const filePath = field.slice(3);
    // При переименовании/копировании следующее поле - исходный путь, не файл.
    if (status.startsWith("R") || status.startsWith("C")) index += 1;
    if (filePath) {
      files.push(filePath);
      changes.push({ path: filePath, kind: gitChangeKind(status), untracked: status === "??" });
    }
  }
  return {
    isRepo: true,
    branch: header.branch,
    repoPrefix,
    dirtyCount: files.length,
    files,
    changes,
    upstream: header.upstream,
    ahead: header.ahead,
    behind: header.behind,
    operation: null,
  };
}

export async function readGitWorkspaceStatus(cwd: string): Promise<GitWorkspaceStatus> {
  const [result, operation] = await Promise.all([
    runShellCommand(cwd, STATUS_COMMAND),
    runShellCommand(cwd, OPERATION_COMMAND),
  ]);
  if (result.exitCode !== 0) return { ...NOT_REPO };
  const normalized = result.stdout.replace(/\r\n/g, "\n");
  if (!normalized.includes("## ")) return { ...NOT_REPO };
  const status = parseGitStatusOutput(normalized);
  status.operation = operation.exitCode === 0 ? parseGitOperation(operation.stdout) : null;
  return status;
}

/** Последнее известное состояние по папке (реактивно для шапки и диалога). */
export const gitStatusByCwd = reactive<Record<string, GitWorkspaceStatus>>({});
const pendingStatus = new Map<string, Promise<void>>();

export function gitStatusFor(cwd: string): GitWorkspaceStatus | null {
  return gitStatusByCwd[cwd] ?? null;
}

/** Перечитывает состояние git папки; параллельные вызовы склеиваются. */
export function refreshGitStatus(cwd: string): Promise<void> {
  const pending = pendingStatus.get(cwd);
  if (pending) return pending;
  const run = readGitWorkspaceStatus(cwd)
    .then((status) => {
      gitStatusByCwd[cwd] = status;
    })
    .catch(() => {
      // Сбой git не должен ронять шапку: состояние догонится следующей проверкой.
    })
    .finally(() => {
      pendingStatus.delete(cwd);
    });
  pendingStatus.set(cwd, run);
  return run;
}

function isWindowsCwd(cwd: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(cwd);
}

function pathKey(path: string, cwd: string): string {
  const slashed = path.replace(/\\/g, "/");
  return isWindowsCwd(cwd) ? slashed.toLowerCase() : slashed;
}

/** Ключ сравнения путей git и сессии (Windows без регистра). */
export function gitPathKey(path: string, cwd: string): string {
  return pathKey(path, cwd);
}

/** Путь файла сессии в координатах git (от корня репозитория). */
export function gitPathForSessionFile(sessionPath: string, status: GitWorkspaceStatus | null): string {
  if (!status) return sessionPath;
  return `${status.repoPrefix}${sessionPath.replace(/\\/g, "/")}`;
}

function isSessionRelative(path: string): boolean {
  return !/^[A-Za-z]:[\\/]/.test(path) && !path.startsWith("/") && !path.startsWith("\\");
}

/** Файлы, измененные агентом в сессии (Write/Edit/MultiEdit/NotebookEdit)
 *  путями относительно папки сессии. */
export function sessionEditedFiles(tab: SessionTab): SessionCommitFile[] {
  const files = new Map<string, SessionCommitFile>();
  for (const entries of buildMessageFiles(tab.messages, tab.cwd).values()) {
    for (const entry of entries) {
      if (entry.origin !== "edited" || !isSessionRelative(entry.path)) continue;
      files.set(entry.key, { key: entry.key, path: entry.path });
    }
  }
  return [...files.values()];
}

/** Файлы сессии, которые сейчас реально изменены в рабочем дереве. */
export function changedSessionFiles(
  tab: SessionTab,
  status: GitWorkspaceStatus | null,
): SessionCommitFile[] {
  if (!status?.isRepo) return [];
  const kindByPath = new Map(
    status.changes.map((change) => [pathKey(change.path, tab.cwd), change.kind]),
  );
  const files: SessionCommitFile[] = [];
  for (const file of sessionEditedFiles(tab)) {
    const kind = kindByPath.get(pathKey(gitPathForSessionFile(file.path, status), tab.cwd));
    if (kind) files.push({ ...file, kind });
  }
  return files;
}

/** Черновик сообщения коммита: заголовок сессии и список ее файлов. */
export function buildCommitDraft(tab: SessionTab, files: string[]): string {
  const rawTitle = tab.title.trim();
  const title =
    rawTitle && rawTitle !== NEW_SESSION_TITLE && rawTitle !== UNTITLED_SESSION
      ? rawTitle
      : "Изменения сессии";
  const subject = title.slice(0, 72);
  if (files.length === 0) return subject;
  return `${subject}\n\n${files.map((file) => `- ${file}`).join("\n")}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export interface CommitOptions {
  /** Дополнить последний коммит (git commit --amend). */
  amend?: boolean;
}

function repoPathSpec(repoPath: string): string {
  return shellQuote(`:/${repoPath.replace(/\\/g, "/")}`);
}

/** Инициализирует git-репозиторий в папке сессии: до этого панель git
 *  просто не показывается, а после init появляется чип ветки. */
export async function initGitRepository(cwd: string): Promise<string> {
  const result = await runShellCommand(cwd, "git init");
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось инициализировать git-репозиторий"));
  }
  await refreshGitStatus(cwd);
  return "Git-репозиторий инициализирован";
}

/** Коммит выбранных файлов (пути от корня репозитория): git add -A по ним и
 *  git commit; amend дополняет последний коммит. Свежее состояние git
 *  перечитывается, чтобы не тащить в коммит исчезнувшие правки. */
export async function hasGitHead(cwd: string): Promise<boolean> {
  const result = await runShellCommand(cwd, "git rev-parse --verify HEAD");
  return result.exitCode === 0;
}

export async function commitSelectedChanges(
  cwd: string,
  repoPaths: readonly string[],
  message: string,
  options: CommitOptions = {},
): Promise<CommitOutcome> {
  const text = message.trim();
  if (!text) throw new Error("Пустое сообщение коммита");
  const paths = [...new Set(repoPaths.map((path) => path.replace(/\\/g, "/")).filter(Boolean))];
  if (paths.length === 0) throw new Error("Не выбрано ни одного файла для коммита");
  const status = await readGitWorkspaceStatus(cwd);
  if (!status.isRepo) throw new Error("Папка сессии не git-репозиторий");
  const changed = new Set(status.changes.map((change) => pathKey(change.path, cwd)));
  const targets = paths.filter((path) => changed.has(pathKey(path, cwd)));
  if (targets.length === 0) throw new Error("Выбранные файлы не изменены в рабочем дереве");
  if (options.amend) {
    const head = await runShellCommand(cwd, "git rev-parse --verify HEAD");
    if (head.exitCode !== 0) throw new Error("Дополнить нечего: в репозитории еще нет коммитов");
  }
  const add = await runShellCommand(cwd, `git add -A -- ${targets.map(repoPathSpec).join(" ")}`);
  if (add.exitCode !== 0) {
    throw new Error(gitFailureText(add, "Не удалось подготовить файлы к коммиту"));
  }
  const amendFlag = options.amend ? "--amend " : "";
  const commit = await runShellCommand(cwd, `git commit ${amendFlag}-m ${shellQuote(text)}`);
  if (commit.exitCode !== 0) {
    throw new Error(gitFailureText(commit, "Не удалось выполнить коммит"));
  }
  gitStatusByCwd[cwd] = await readGitWorkspaceStatus(cwd);
  const hash = /\[[^\]]+\s+([0-9a-f]{7,})\]/.exec(commit.stdout)?.[1] ?? null;
  const short = hash ? hash.slice(0, 7) : null;
  if (options.amend) {
    return { summary: short ? `Коммит дополнен: ${short}` : "Последний коммит дополнен", hash };
  }
  return { summary: short ? `Коммит ${short} создан` : "Коммит создан", hash };
}

/** Отменяет правки файла в рабочем дереве: отслеживаемый возвращает к HEAD,
 *  новый (неотслеживаемый) удаляет. */
export async function discardGitFile(cwd: string, change: GitChangedFile): Promise<string> {
  const path = change.path.replace(/\\/g, "/");
  const spec = shellQuote(`:/${path}`);
  if (change.untracked) {
    const clean = await runShellCommand(cwd, `git clean -f -- ${spec}`);
    if (clean.exitCode !== 0) {
      throw new Error(gitFailureText(clean, "Не удалось удалить новый файл"));
    }
    gitStatusByCwd[cwd] = await readGitWorkspaceStatus(cwd);
    return `Новый файл удален: ${path}`;
  }
  const head = await runShellCommand(cwd, "git rev-parse --verify HEAD");
  const result =
    head.exitCode === 0
      ? await runShellCommand(cwd, `git restore --staged --worktree --source=HEAD -- ${spec}`)
      : await runShellCommand(cwd, `git rm -f --cached --ignore-unmatch -- ${spec}`);
  if (result.exitCode !== 0) {
    throw new Error(gitFailureText(result, "Не удалось отменить правки файла"));
  }
  gitStatusByCwd[cwd] = await readGitWorkspaceStatus(cwd);
  return `Правки отменены: ${path}`;
}
