// Подготовка запроса к модели для сообщения коммита: заголовок сессии,
// виды изменений и усеченный diff файлов сессии. Модель вызывается без
// инструментов, поэтому весь нужный контекст уходит в промпт.

import { runShellCommand } from "../api/shell";
import { repoAbsolutePath } from "./git-file-diff";
import type { GitChangeKind, SessionCommitFile } from "./session-git";
import { gitChangeKindShortLabel } from "./session-git";

const MAX_DIFF_CHARS = 12_000;
const MAX_UNTRACKED_FILES = 3;
const MAX_PROMPT_TITLE_CHARS = 80;

/** Служебная разметка вызова инструментов (DSML у DeepSeek, XML-вызовы):
 *  модель без инструментов иногда все равно пытается вызвать Bash текстом. */
const TOOL_MARKUP = /DSML|<\|[a-z0-9_-]*\|?>?|<｜|｜>|<function_calls|<\/?(?:invoke|parameter)\b|antml:/i;
export const TOOL_MARKUP_ERROR =
  "Модель попыталась вызвать инструмент вместо текста. Попробуйте еще раз или напишите текст вручную";

export function looksLikeToolMarkup(text: string): boolean {
  return TOOL_MARKUP.test(text);
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Diff файлов коммита (пути от корня репозитория): отслеживаемые правки
 *  одним вызовом, новые файлы - сравнением с пустым. Сбой git не ломает
 *  генерацию: уйдет хотя бы список файлов. */
export async function collectCommitDiff(
  cwd: string,
  files: readonly SessionCommitFile[],
  repoPrefix = "",
): Promise<string> {
  if (files.length === 0) return "";
  const quoted = files
    .map((file) => shellQuote(`:/${file.path.replace(/\\/g, "/")}`))
    .join(" ");
  const parts: string[] = [];
  const tracked = await runShellCommand(cwd, `git diff --no-color -- ${quoted}`);
  if (tracked.stdout.trim()) parts.push(tracked.stdout.trim());
  const added = files
    .filter((file) => (file.kind ?? "modified") === "added")
    .slice(0, MAX_UNTRACKED_FILES);
  for (const file of added) {
    const absolute = repoAbsolutePath(cwd, repoPrefix, file.path);
    const untracked = await runShellCommand(
      cwd,
      `git diff --no-color --no-index -- /dev/null ${shellQuote(absolute)}`,
    );
    if (untracked.stdout.trim()) parts.push(untracked.stdout.trim());
  }
  return parts.join("\n").slice(0, MAX_DIFF_CHARS);
}

function kindLabel(kind: GitChangeKind | undefined): string {
  return gitChangeKindShortLabel(kind ?? "modified");
}

/** Промпт для модели: русское сообщение коммита по сути изменений. */
export function buildCommitMessagePrompt(
  sessionTitle: string,
  files: readonly SessionCommitFile[],
  diff: string,
): string {
  const title = sessionTitle.trim().slice(0, MAX_PROMPT_TITLE_CHARS) || "без названия";
  const fileLines = files.map((file) => `- ${kindLabel(file.kind)}: ${file.path}`).join("\n");
  const sections = [
    "Напиши сообщение для git-коммита на русском языке.",
    "Ответь только текстом сообщения: без markdown, кавычек, пояснений и лишних строк.",
    "Не вызывай инструменты (Bash и любые другие) и не пиши разметку вызовов (DSML, XML, tool calls): весь нужный diff уже ниже, просто напиши сообщение по нему.",
    "Первая строка - короткий заголовок до 72 символов в повелительном наклонении (что сделать). При необходимости добавь пустую строку и пункты списка с деталями.",
    `Заголовок сессии: ${title}`,
    "Измененные файлы:\n" + fileLines,
  ];
  if (diff.trim()) sections.push("Diff изменений:\n" + diff.trim());
  return sections.join("\n\n");
}

/** Чистит ответ модели: убирает обрамляющие markdown-заборы и лишние пустые строки. */
export function normalizeGeneratedCommitMessage(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(trimmed);
  return (fenced?.[1] ?? trimmed).trim();
}
