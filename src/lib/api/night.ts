import { call } from "./call";

/** Задача очереди ночной смены (B10). */
export interface NightTask {
  text: string;
  /** Отмечена как "- [x]" в файле очереди. */
  done: boolean;
}

export interface NightQueue {
  path: string;
  exists: boolean;
  raw: string;
  tasks: NightTask[];
}

/** Очередь из .onto-night.md папки сессии; нет файла - пустая очередь. */
export function readNightQueue(cwd: string): Promise<NightQueue> {
  return call<NightQueue>("night_queue_read", { cwd });
}

/** Сохраняет markdown очереди в папку сессии и возвращает разобранные задачи. */
export function writeNightQueue(cwd: string, text: string): Promise<NightQueue> {
  return call<NightQueue>("night_queue_write", { cwd, text });
}
