// Клиент воркера распознавания на стороне страницы: создает asr-worker,
// по его просьбе порождает воркеров-помощников (вложенные воркеры в
// Chromium не работают) и маршрутизирует события в вызывающий код.

import { HELPER_SOURCE, type HelperSpawnRequest } from "./tinyasr-wasm";

export interface TranscriptUpdate {
  committed: string;
  partial: string;
  full: string;
}

export type AsrWorkerEvent =
  | { type: "ready"; threads: number }
  | { type: "error"; message: string }
  | { type: "transcript"; update: TranscriptUpdate }
  | { type: "finished" };

// Помощники должны жить, пока жив движок: держим ссылки до конца страницы.
const liveHelpers: Worker[] = [];

export function createAsrWorker(onEvent: (event: AsrWorkerEvent) => void): Worker {
  const worker = new Worker(new URL("./asr-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (message: MessageEvent) => {
    const data = message.data as { type: string };
    if (data.type === "spawnHelpers") {
      spawnHelpers(worker, message.data.request as HelperSpawnRequest).catch((error: unknown) => {
        worker.postMessage({ type: "helpersFailed", message: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    onEvent(message.data as AsrWorkerEvent);
  };
  worker.onerror = (event) => {
    onEvent({ type: "error", message: event.message || "Ошибка воркера распознавания" });
  };
  return worker;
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
        liveHelpers.push(helper);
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
