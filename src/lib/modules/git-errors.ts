// Понятные русские сообщения для частых ошибок git: сырой stderr
// переводится в действие ("что сделать"), незнакомые ошибки остаются как есть.

import type { ShellCommandResult } from "../api/shell";

interface GitErrorRule {
  pattern: RegExp;
  /** Текст ошибки или функция от совпадения (когда важен захват вроде пути). */
  message: string | ((match: RegExpExecArray) => string);
}

/** Порядок важен: частные случаи должны идти раньше общих. */
const GIT_ERROR_RULES: GitErrorRule[] = [
  {
    pattern: /already used by worktree at '([^']+)'/,
    message: (match) =>
      `Ветка уже выбрана в worktree ${match[1]}: переключите его на другую ветку или удалите`,
  },
  { pattern: /not a git repository/i, message: "Папка не git-репозиторий" },
  {
    pattern: /index\.lock|Unable to create '.*\.git\/index\.lock'/i,
    message: "Git занят другим процессом: повторите через пару секунд",
  },
  {
    pattern:
      /Author identity unknown|unable to auto-detect email address|Please tell me who you are|empty ident name/i,
    message: "Не настроен автор коммита: задайте git config --global user.name и user.email",
  },
  {
    pattern:
      /would be overwritten by checkout|untracked working tree files would be overwritten|would be overwritten by merge|Your local changes to the following files|not uptodate\. Cannot merge/i,
    message: "Незакоммиченные правки конфликтуют с операцией: закоммитьте их или спрячьте в stash",
  },
  {
    pattern: /non-fast-forward|fetch first|Updates were rejected because the remote contains work/i,
    message: "Remote ушел вперед: сначала заберите изменения (Забрать), потом отправляйте",
  },
  {
    pattern:
      /Not possible to fast-forward|divergent branches|Need to specify how to reconcile divergent branches/i,
    message: "Ветка разошлась с remote: выберите в диалоге merge или rebase",
  },
  {
    pattern: /CONFLICT \(|Automatic merge failed|could not apply|error: could not revert|error: could not apply/i,
    message: "Возник конфликт: разрешите конфликтные файлы в панели git и продолжите операцию",
  },
  {
    pattern: /has no upstream branch|no upstream configured|no tracking information/i,
    message: "У ветки нет upstream: опубликуйте ветку или задайте upstream",
  },
  {
    pattern: /couldn't find remote ref|remote ref does not exist/i,
    message: "На remote нет такой ветки",
  },
  {
    pattern:
      /Authentication failed|could not read Username|could not read Password|Permission to .* denied|terminal prompts disabled|access denied|Invalid username or/i,
    message: "Remote не пустил: проверьте доступ и учетные данные (SSH-ключ или токен)",
  },
  {
    pattern:
      /Could not resolve host|unable to access|Failed to connect|Connection timed out|Could not read from remote repository/i,
    message: "Нет связи с remote: проверьте сеть и адрес репозитория",
  },
  {
    pattern: /is not fully merged/i,
    message: "В ветке есть несмерженные коммиты: удалите ее с силой, если это осознанно",
  },
  {
    pattern: /contains modified or untracked files|use --force to delete/i,
    message:
      "В worktree есть незакоммиченные правки или новые файлы: сначала закоммитьте их или удалите worktree вручную",
  },
  {
    pattern: /Cannot delete branch .* checked out at/i,
    message: "Ветка выбрана в worktree: сначала переключите его на другую ветку или удалите worktree",
  },
  {
    pattern: /Cannot delete branch .* used by worktree/i,
    message: "Ветка выбрана в worktree: сначала переключите его на другую ветку или удалите worktree",
  },
  {
    pattern: /a branch named .* already exists|branch named .* already exists/i,
    message: "Ветка с таким именем уже существует",
  },
  {
    pattern: /is not a valid branch name|not a valid branch name|invalid branch name/i,
    message: "Некорректное имя ветки",
  },
  {
    pattern: /nothing to commit|no changes added to commit|No local changes to save/i,
    message: "Нечего коммитить: выбранные файлы не изменились",
  },
  {
    pattern: /bad revision|unknown revision|ambiguous argument/i,
    message: "Коммит или ветка не найдены",
  },
  {
    pattern: /destination path .* already exists|already exists/i,
    message: "Объект с таким именем уже существует",
  },
];

/** Перевод сырого вывода git в понятное сообщение; null - правило не подошло. */
export function describeGitOutput(raw: string): string | null {
  const text = raw.replace(/\r\n/g, "\n");
  if (!text.trim()) return null;
  for (const rule of GIT_ERROR_RULES) {
    const match = rule.pattern.exec(text);
    if (!match) continue;
    return typeof rule.message === "function" ? rule.message(match) : rule.message;
  }
  return null;
}

/** Текст ошибки git для исключения: русское правило, иначе сырой хвост. */
export function gitFailureText(
  result: Pick<ShellCommandResult, "stdout" | "stderr">,
  fallback: string,
): string {
  const raw = (result.stderr.trim() || result.stdout.trim()).replace(/\r\n/g, "\n");
  const mapped = describeGitOutput(raw);
  if (mapped) return mapped;
  const detail = raw.slice(0, 300).trim();
  return detail ? `${fallback}: ${detail}` : fallback;
}
