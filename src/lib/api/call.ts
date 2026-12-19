import { invoke } from "@tauri-apps/api/core";

/** Ошибки приходят с бэкенда строкой и пробрасываются вызывающему как есть. */
export function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(command, args);
}

/** Приводит пойманную ошибку к читаемой строке для интерфейса. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
