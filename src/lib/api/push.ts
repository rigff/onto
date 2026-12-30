// Пуши на телефон через ntfy (B4): настройки живут на хосте (push.json),
// окно хоста шлет события, веб-клиенты только читают настройки.

import { call } from "./call";

export interface PushConfig {
  enabled: boolean;
  /** Базовый адрес ntfy (свой сервер или https://ntfy.sh); пусто - не настроено. */
  url: string;
  /** Тема (topic), на которую подписан телефон. */
  topic: string;
  /** Вопросы и разрешения из ленты. */
  onAttention: boolean;
  /** Пауза и завершение автопилота. */
  onAutopilot: boolean;
  /** Упавшие фоновые задачи. */
  onBackgroundFailed: boolean;
  lastError?: string | null;
  lastSentAt?: number | null;
}

export type PushEventKind = "attention" | "autopilot" | "background-failed";

export interface PushEvent {
  kind: PushEventKind;
  title: string;
  message: string;
  /** Запрос разрешения этой сессии: хост добавит в пуш кнопки «Разрешить» и «Отклонить». */
  permissionSessionId?: string;
  /** id запроса разрешения: кнопка ответит только на него, а не на следующий запрос. */
  permissionRequestId?: string;
}

export const PUSH_CONFIG_DEFAULTS: PushConfig = {
  enabled: false,
  url: "",
  topic: "",
  onAttention: true,
  onAutopilot: true,
  onBackgroundFailed: true,
};

export function getPushConfig(): Promise<PushConfig> {
  return call<PushConfig>("push_config");
}

export function updatePushConfig(config: PushConfig): Promise<PushConfig> {
  return call<PushConfig>("push_update_config", { config });
}

/** Отправляет событие, если оно включено в настройках; false - пропущено. */
export function sendPushEvent(event: PushEvent): Promise<boolean> {
  return call<boolean>("push_send", { event });
}

/** Тестовый пуш на сохраненные адрес и тему. */
export function testPush(): Promise<void> {
  return call<void>("push_test");
}
