// Клиенты воркеров движка (распознавание и определение языка) на стороне
// страницы: создают воркер, по его просьбе порождают воркеров-помощников
// (вложенные воркеры в Chromium не работают) и маршрутизируют события.

import { HELPER_SOURCE, type HelperSpawnRequest } from "./tinyasr-wasm";

export interface TranscriptUpdate {
  committed: string;
  partial: string;
  full: string;
}

export type AsrWorkerEvent =
  | { type: "ready"; threads: number; languages: string[] }
  | { type: "error"; message: string }
  | { type: "transcript"; session: number; update: TranscriptUpdate }
  | { type: "finished" };

export interface LanguageProbability {
  lang: string;
  p: number;
}

export type LidWorkerEvent =
  | { type: "ready"; threads: number }
  | { type: "error"; message: string }
  | { type: "probs"; id: number; speechSamples: number; top: LanguageProbability[] | null };

// Помощники живут, пока жив их движок: при смене модели воркер с ними
// останавливается, чтобы не копить потоки старых моделей.
const workerHelpers = new WeakMap<Worker, Worker[]>();

// new Worker(new URL(...)) должен оставаться литералом на месте вызова:
// иначе Vite не распознает воркер как точку сборки и положит в dist сырой TS.
export function createAsrWorker(onEvent: (event: AsrWorkerEvent) => void): Worker {
  return setupEngineWorker(new Worker(new URL("./asr-worker.ts", import.meta.url), { type: "module" }), onEvent);
}

export function createLidWorker(onEvent: (event: LidWorkerEvent) => void): Worker {
  return setupEngineWorker(
    new Worker(new URL("./asr-lid-worker.ts", import.meta.url), { type: "module" }),
    onEvent,
  );
}

function setupEngineWorker<T>(worker: Worker, onEvent: (event: T) => void): Worker {
  workerHelpers.set(worker, []);
  worker.onmessage = (message: MessageEvent) => {
    const data = message.data as { type: string };
    if (data.type === "spawnHelpers") {
      spawnHelpers(worker, message.data.request as HelperSpawnRequest).catch((error: unknown) => {
        worker.postMessage({ type: "helpersFailed", message: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    onEvent(message.data as T);
  };
  worker.onerror = (event) => {
    onEvent({ type: "error", message: event.message || "Ошибка воркера движка" } as unknown as T);
  };
  return worker;
}

/** Останавливает воркер движка вместе с потоками-помощниками. */
export function terminateEngineWorker(worker: Worker): void {
  for (const helper of workerHelpers.get(worker) ?? []) helper.terminate();
  workerHelpers.delete(worker);
  worker.terminate();
}

/** Создает воркеров-помощников из HELPER_SOURCE и ждет их готовности. */
async function spawnHelpers(worker: Worker, request: HelperSpawnRequest): Promise<void> {
  const source = URL.createObjectURL(new Blob([HELPER_SOURCE], { type: "text/javascript" }));
  try {
    await new Promise<void>((resolve, reject) => {
      let ready = 0;
      const timer = setTimeout(() => reject(new Error("helper startup timed out")), 10000);
      request.tops.forEach((top, index) => {
        const helper = new Worker(source);
        const helpers = workerHelpers.get(worker);
        if (helpers) helpers.push(helper);
        else helper.terminate();
        helper.onmessage = () => {
          ready += 1;
          if (ready === request.tops.length) {
            clearTimeout(timer);
            resolve();
          }
        };
        helper.onerror = (event) => {
          event.preventDefault();
          clearTimeout(timer);
          reject(new Error("helper worker failed"));
        };
        helper.postMessage({
          mod: request.mod,
          name: "tinyasr",
          memory: request.memory,
          ctl: request.control,
          top,
          tls: request.tls[index],
          spin: request.spin,
        });
      });
    });
    worker.postMessage({ type: "helpersReady" });
  } finally {
    URL.revokeObjectURL(source);
  }
}
