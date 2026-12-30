// Экспорт переписки в Markdown: в окне диалог сохранения, в браузере скачивание.
// Общий вход для кнопки в шапке сессии и команды палитры Ctrl+K.

import { save } from "@tauri-apps/plugin-dialog";

import { saveTextFile } from "../api/files";
import { isTauri } from "../api/transport";
import type { SessionTab } from "../types";
import { downloadMarkdown, exportFileName, exportSessionToMarkdown } from "./session-export";

export type SessionExportResult = "saved" | "downloaded" | "cancelled";

export async function exportSessionMarkdown(tab: SessionTab): Promise<SessionExportResult> {
  const fileName = exportFileName(tab.title);
  const markdown = exportSessionToMarkdown(tab, new Date());
  if (!isTauri()) {
    downloadMarkdown(fileName, markdown);
    return "downloaded";
  }
  const path = await save({
    title: "Экспорт сессии",
    defaultPath: fileName,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!path) return "cancelled";
  await saveTextFile(path, markdown);
  return "saved";
}
