// Страж правил безопасности автопилота (PreToolUse hook для Bash).
// Onto кладет этот файл в app_data/autonomy и передает процессу сессии
// через --settings, когда автопилот запущен с включенными правилами.
// Запрещено: git push, смена remote, gh, сборка release, разрушение истории.
import fs from "node:fs";

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try {
  input = JSON.parse(raw);
} catch {}

const command = String(input.tool_input?.command ?? "");
const rules = [
  {
    pattern: /\bgit\s+push\b/i,
    message: "git push запрещен правилами безопасности автопилота: коммить локально.",
  },
  {
    pattern: /\bgit\s+remote\s+(add|set-url|set-branches|remove|rename)\b/i,
    message: "Менять remote в автопилоте запрещено.",
  },
  {
    pattern: /\bgit\s+config\b[^\n]*\bremote\./i,
    message: "Менять конфиг remote в автопилоте запрещено.",
  },
  {
    pattern: /--no-verify\b/,
    message: "Флаг --no-verify запрещен правилами автопилота.",
  },
  {
    pattern: /\bgit\s+(reset|rebase|clean|filter-branch)\b/i,
    message: "Переписывать историю и чистить репозиторий в автопилоте запрещено; откатывай свои файлы через git restore -- <файл>.",
  },
  {
    pattern: /\bgh\s+(pr|release|repo|api|issue|run|workflow|secret|auth)\b/i,
    message: "Команды gh в автопилоте не нужны и запрещены.",
  },
  {
    pattern: /\bbuild\.bat\b/i,
    message: "build.bat пересобирает release\\onto.exe; его запускает только человек.",
  },
  {
    pattern: /\btauri\s+(dev|build)\b|\bnpm\s+run\s+tauri\b/i,
    message: "tauri dev/build конфликтует с запущенным приложением; в автопилоте запрещено.",
  },
  {
    pattern: /release[\\/]+onto\.exe/i,
    message: "release\\onto.exe не трогаем: его запускает человек.",
  },
  {
    pattern: /taskkill[^\n]*(onto\.exe|release)/i,
    message: "Нельзя убивать процессы Onto.",
  },
  {
    pattern: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)[a-z]*\s+["']?(\/|~|\$HOME|[A-Za-z]:[\\/]?(?:\s|$))/i,
    message: "Удалять корень, домашний каталог или диск целиком запрещено.",
  },
];

for (const rule of rules) {
  if (rule.pattern.test(command)) {
    process.stderr.write(`${rule.message}\n`);
    process.exit(2);
  }
}
process.exit(0);
