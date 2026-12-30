import { Channel, invoke } from "@tauri-apps/api/core";

import { isTauri, webRpc } from "./transport";

/** Запрос модели за сообщением коммита: папка, модель и готовый промпт. */
export interface CommitMessageRequest {
  cwd: string;
  model?: string;
  prompt: string;
}

/** Поток генерации для окна: кусочек текста и число выходных токенов. */
export interface CommitMessageStreamEvent {
  delta?: string;
  outputTokens?: number;
}

/** Просит модель написать сообщение коммита; в окне дельты идут в onEvent,
 *  в браузере ответ приходит целиком после завершения запроса. */
export function generateCommitMessage(
  request: CommitMessageRequest,
  onEvent: (event: CommitMessageStreamEvent) => void,
): Promise<string> {
  if (!isTauri()) return webRpc<string>("generate_commit_message", { request });
  const stream = new Channel<CommitMessageStreamEvent>();
  stream.onmessage = onEvent;
  return invoke<string>("generate_commit_message", { request, stream });
}
