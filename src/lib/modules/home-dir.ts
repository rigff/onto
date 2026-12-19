import { homeDir } from "../api/sessions";

let cachedHomeDir: Promise<string> | null = null;

/**
 * Домашний каталог пользователя; кэшируется на время жизни окна.
 * Запасной cwd для сессий без каталога в транскрипте и значение
 * по умолчанию в поле новой сессии. Пустая строка - каталог неизвестен.
 */
export function loadHomeDir(): Promise<string> {
  if (!cachedHomeDir) {
    cachedHomeDir = homeDir().catch(() => "");
  }
  return cachedHomeDir;
}
