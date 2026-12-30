import type { DisplayMessage, SessionTab } from "../types";

// Экспорт сессии в Markdown: заголовок, каталог и реплики ленты в порядке
// чата. Служебные вызовы инструментов не выгружаем - они шумят в архиве.

/** Длина ограды больше любого ряда обратных кавычек в тексте. */
function codeFence(text: string): string {
  const runs = text.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  return "`".repeat(Math.max(3, longest + 1));
}

function fencedBlock(text: string): string {
  const fence = codeFence(text);
  return `${fence}\n${text}\n${fence}`;
}

function detailsBlock(summary: string, body: string): string {
  return `<details>\n<summary>${summary}</summary>\n\n${body.trim()}\n\n</details>`;
}

function messageBlock(message: DisplayMessage): string | null {
  switch (message.kind) {
    case "user": {
      const images = message.images?.length
        ? `\n\n_Изображений: ${message.images.length}_`
        : "";
      return `**Пользователь:**\n\n${message.text}${images}`;
    }
    case "assistant":
      if (message.streaming || message.text.trim().length === 0) return null;
      return `**Claude:**\n\n${message.text}`;
    case "thinking":
      if (message.text.trim().length === 0) return null;
      return detailsBlock("Размышления", message.text);
    case "command":
      return `Команда: \`${message.text}\``;
    case "command_output":
      return fencedBlock(message.text);
    case "shell_command":
      return `Shell: \`${message.text}\``;
    case "shell":
      return fencedBlock(message.text);
    case "compact_summary":
      return detailsBlock("Контекст диалога сжат", message.text);
    case "autonomy_continue":
      return `_Автопилот: продолжение_`;
    case "notification":
      return `_${message.text}_`;
    case "verify":
      if (!message.verify) return null;
      return detailsBlock(
        `Проверки после хода: ${message.verify.ok ? "прошла" : "не прошла"}`,
        message.verify.results
          .map((result) => `\`${result.command}\` - ${result.ok ? "прошла" : "провалена"}`)
          .join("\n"),
      );
    case "tool_use":
    case "tool_result":
      return null;
  }
}

/** Вся переписка сессии одним Markdown-документом. */
export function exportSessionToMarkdown(tab: SessionTab, exportedAt: Date): string {
  const title = tab.title.trim() || "Сессия Onto";
  const lines: string[] = [`# ${title}`, "", `- Каталог: \`${tab.cwd}\``];
  if (tab.model) lines.push(`- Модель: ${tab.model}`);
  lines.push(`- Экспортировано: ${exportedAt.toLocaleString("ru-RU")}`, "");
  for (const message of tab.messages) {
    const block = messageBlock(message);
    if (block) lines.push("---", "", block, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Имя файла из заголовка сессии: запрещенные в имени символы заменяются. */
export function exportFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .split("")
    .filter((char) => char >= " ")
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return `${cleaned || "onto-session"}.md`;
}

/** Скачивание файла в браузере: временная ссылка с Blob-ом. */
export function downloadMarkdown(fileName: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
