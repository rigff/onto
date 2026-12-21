// Ссылки из чата открываются браузером по умолчанию: WebView не должен
// уходить со страницы приложения, иначе сессии пришлось бы поднимать заново.

import { call } from "../api/call";
import { isTauri } from "../api/transport";

const EXTERNAL_SCHEME = /^(https?:|mailto:)/i;

/** Открывает ссылку: в окне Tauri - системным браузером через бэкенд,
 *  в обычном браузере - новой вкладкой, чтобы приложение осталось открытым. */
export function openExternalUrl(url: string): void {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  void call<void>("open_external_url", { url }).catch((error: unknown) => {
    console.error("[onto] Не удалось открыть ссылку:", error);
  });
}

/**
 * Перехватывает клики по ссылкам во всем окне (обычные, средний клик,
 * клавиатура): навигацию внутри WebView гасим всегда, внешние адреса
 * отдаем системе.
 */
export function installExternalLinkGuard(): () => void {
  function onActivate(event: MouseEvent): void {
    if (event.type === "auxclick" && event.button !== 1) return;
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    if (!link) return;
    const href = link.getAttribute("href")?.trim() ?? "";
    event.preventDefault();
    if (EXTERNAL_SCHEME.test(href)) openExternalUrl(href);
  }
  window.addEventListener("click", onActivate, true);
  window.addEventListener("auxclick", onActivate, true);
  return () => {
    window.removeEventListener("click", onActivate, true);
    window.removeEventListener("auxclick", onActivate, true);
  };
}
