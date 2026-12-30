// Чистая логика пушей (B4): запись inbox внимания превращается в короткое
// уведомление для телефона (заголовок и текст).

import type { PushEvent } from "../api/push";
import type { AttentionItem } from "./attention-inbox";

export function pushEventForItem(item: AttentionItem): PushEvent {
  const subject = `${item.sessionTitle}: ${item.detail}`;
  switch (item.kind) {
    case "question":
      return { kind: "attention", title: "Вопрос в сессии", message: subject };
    case "plan":
      return { kind: "attention", title: "План ждет одобрения", message: subject };
    case "permission":
      return {
        kind: "attention",
        title: "Нужно разрешение",
        message: subject,
        permissionSessionId: item.sessionId,
        permissionRequestId: item.permissionRequestId,
      };
    case "autopilot-paused":
      return { kind: "autopilot", title: "Автопилот на паузе", message: subject };
    case "autopilot-finished":
      return { kind: "autopilot", title: "Смена завершена", message: `${item.sessionTitle}: ${item.reason}` };
    case "background-failed":
      return { kind: "background-failed", title: "Фоновая задача упала", message: subject };
  }
}
