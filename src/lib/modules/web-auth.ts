// Вход в веб-версию: перед запуском приложения в браузере проверяем
// cookie-сессию. Код доступа из QR приходит в hash ссылки и сразу меняется
// на cookie, чтобы не остаться в адресной строке и истории браузера.

import { fetchAuthStatus, isTauri, loginWithToken } from "../api/transport";

const TOKEN_HASH_PREFIXES = ["#token=", "#t="];
const LOGIN_ERROR_KEY = "onto.login-error";

/** true - приложение можно запускать (окно Tauri или вход выполнен). */
export async function ensureWebAccess(): Promise<boolean> {
  if (isTauri()) return true;
  const token = takeTokenFromHash();
  if (token) {
    const result = await loginWithToken(token);
    if (result.ok) return true;
    // Код из ссылки мог устареть (перевыпущен): покажем это на экране входа.
    rememberLoginError(result.error ?? "Неверный код доступа");
    return false;
  }
  return fetchAuthStatus();
}

/** Достает код из hash и убирает его из адресной строки. */
function takeTokenFromHash(): string | null {
  const hash = window.location.hash;
  const prefix = TOKEN_HASH_PREFIXES.find((candidate) => hash.startsWith(candidate));
  if (!prefix) return null;
  const token = decodeURIComponent(hash.slice(prefix.length).trim());
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return token || null;
}

/** Ошибка входа переживает перезагрузку страницы до показа формы. */
export function rememberLoginError(message: string): void {
  try {
    sessionStorage.setItem(LOGIN_ERROR_KEY, message);
  } catch {
    // Хранилище недоступно: форма входа просто не покажет причину.
  }
}

/** Забирает сохраненную ошибку входа (однократно). */
export function takeLoginError(): string | null {
  try {
    const message = sessionStorage.getItem(LOGIN_ERROR_KEY);
    sessionStorage.removeItem(LOGIN_ERROR_KEY);
    return message;
  } catch {
    return null;
  }
}
