import { invoke } from "@tauri-apps/api/core";

import { isTauri, webRpc } from "./transport";

/** Команда ядра: в окне Tauri через IPC, в браузере через веб-сервер. */
export function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return isTauri() ? invoke<T>(command, args) : webRpc<T>(command, args);
}

/** Приводит пойманную ошибку к читаемой строке для интерфейса. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
