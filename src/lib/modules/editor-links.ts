// Ссылки на файл в редакторе VS Code: vscode://file/<путь>:<строка>
// работает на Windows (диск в нижнем регистре) и macOS/Linux.

import { call } from "../api/call";
import { isTauri } from "../api/transport";

function editorPath(path: string): string {
  const slashed = path.trim().replace(/\\/g, "/");
  if (/^[A-Za-z]:\//.test(slashed)) return `/${slashed[0]?.toLowerCase() ?? ""}${slashed.slice(1)}`;
  return slashed.startsWith("/") ? slashed : `/${slashed}`;
}

/** Адрес vscode://file/... для файла и строки (строка опциональна). */
export function editorFileUrl(path: string, line?: number): string {
  const encoded = encodeURI(editorPath(path)).replace(/#/g, "%23").replace(/\?/g, "%3F");
  const lineSuffix = line && line > 0 ? `:${Math.floor(line)}` : "";
  return `vscode://file${encoded}${lineSuffix}`;
}

/** Открывает файл в редакторе: в окне Tauri через системный обработчик,
 *  в браузере - новой вкладкой (если браузер разрешает свою схему). */
export function openFileInEditor(path: string, line?: number): Promise<void> {
  const url = editorFileUrl(path, line);
  if (isTauri()) return call<void>("open_external_url", { url });
  window.open(url, "_blank", "noopener,noreferrer");
  return Promise.resolve();
}
