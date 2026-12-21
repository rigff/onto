import { call } from "./call";

/** Состояние веб-доступа для вкладки настроек (только в окне Tauri). */
export interface WebAccessInfo {
  enabled: boolean;
  running: boolean;
  port: number;
  https: boolean;
  /** Код доступа для входа с других устройств. */
  token: string;
  /** Адреса подключения (схема, IP машины, порт). */
  urls: string[];
  /** QR-код ссылки с кодом доступа (SVG). */
  qrSvg: string | null;
  /** Последняя ошибка запуска (занятый порт и подобное). */
  error: string | null;
}

/** Текущие настройки и состояние встроенного веб-сервера. */
export function webAccessInfo(): Promise<WebAccessInfo> {
  return call<WebAccessInfo>("web_access_info");
}

/** Включает, выключает или перенастраивает веб-доступ. */
export function setWebAccess(enabled: boolean, port: number, https: boolean): Promise<WebAccessInfo> {
  return call<WebAccessInfo>("set_web_access", { enabled, port, https });
}

/** Новый код доступа: все подключенные устройства придется ввести заново. */
export function regenerateWebToken(): Promise<WebAccessInfo> {
  return call<WebAccessInfo>("regenerate_web_token");
}
