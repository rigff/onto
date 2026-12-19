// Распознавание речи через tinyasr: главный поток окна только загружает
// модели по IPC и держит интерфейс, а движок и инференс живут в asr-worker.
// Слова в событиях tinyasr несут свои пробелы внутри text, поэтому текст
// склеивается по правилам демо (см. renderWords в asr-worker).

import { ref, type Ref } from "vue";

import { describeError } from "../api/call";
import { downloadModels, loadModelBytes, modelStatus } from "../api/voice";
import { createAsrWorker, type AsrWorkerEvent } from "./asr-worker-host";

const ASR_MODEL_FILE = "en-ru-uk.tzf";
const VAD_MODEL_FILE = "silero_vad.onnx";

let worker: Worker | null = null;
let modelsPromise: Promise<void> | null = null;
let pendingReady: { resolve: () => void; reject: (error: Error) => void } | null = null;
let activeTranscript: LiveTranscript | null = null;

/** Живой транскрипт: финальный текст и текущий частичный хвост. */
export interface LiveTranscript {
  committed: Ref<string>;
  partial: Ref<string>;
  /** Склейка финала и хвоста для показа в поле ввода. */
  full: Ref<string>;
}

/** Стриминговая сессия распознавания одного сообщения. */
export interface RecognizerSession {
  push(pcm: Float32Array): void;
  finish(): void;
}

function ensureWorker(): Worker {
  worker ??= createAsrWorker(onWorkerEvent);
  return worker;
}

function onWorkerEvent(event: AsrWorkerEvent): void {
  if (event.type === "ready") {
    pendingReady?.resolve();
    pendingReady = null;
    return;
  }
  if (event.type === "error") {
    if (pendingReady) {
      pendingReady.reject(new Error(event.message));
      pendingReady = null;
    } else {
      console.error("[onto] Ошибка распознавания:", event.message);
    }
    return;
  }
  if (event.type === "transcript" && activeTranscript) {
    activeTranscript.committed.value = event.update.committed;
    activeTranscript.partial.value = event.update.partial;
    activeTranscript.full.value = event.update.full;
  }
}

/** Загружает модели (скачивая при первом использовании) и передает их воркеру. */
export function ensureAsrReady(onProgress?: (message: string) => void): Promise<void> {
  modelsPromise ??= (async () => {
    const status = await modelStatus();
    if (!status.modelReady || !status.vadReady) {
      onProgress?.("Скачивание моделей распознавания речи...");
      await downloadModels();
    }
    onProgress?.("Загрузка модели в память...");
    const [asrBuffer, vadBuffer] = await Promise.all([
      loadModelBytes(ASR_MODEL_FILE),
      loadModelBytes(VAD_MODEL_FILE),
    ]);
    const target = ensureWorker();
    const ready = new Promise<void>((resolve, reject) => {
      pendingReady = { resolve, reject };
    });
    target.postMessage({ type: "init", asr: asrBuffer, vad: vadBuffer }, [asrBuffer, vadBuffer]);
    await ready;
  })();
  return modelsPromise.catch((error) => {
    // Сброс позволяет повторить попытку после исправления причины ошибки.
    modelsPromise = null;
    throw new Error(describeError(error));
  });
}

/**
 * Заранее грузит модель в воркер, если файлы уже скачаны: первое включение
 * микрофона не ждет чтения 40 МБ и инициализации движка. Если моделей нет,
 * ничего не скачиваем - это случится при первом запуске записи.
 */
export function prewarmAsr(): void {
  void modelStatus()
    .then((status) => {
      if (status.modelReady && status.vadReady) return ensureAsrReady();
      return undefined;
    })
    .catch(() => {
      // Прогрев не критичен: при нажатии на микрофон попробуем еще раз.
    });
}

/** Создает сессию в воркере и возвращает управление с живым транскриптом. */
export async function startRecognition(): Promise<{
  session: RecognizerSession;
  transcript: LiveTranscript;
}> {
  await ensureAsrReady();
  const target = ensureWorker();
  const committed = ref("");
  const partial = ref("");
  const full = ref("");
  activeTranscript = { committed, partial, full };
  target.postMessage({ type: "start" });
  return {
    session: {
      push(pcm: Float32Array): void {
        // Буфер чанка передаем воркеру без копии; view на часть большего
        // буфера сначала копируем, чтобы не отобрать лишнее.
        const chunk =
          pcm.byteOffset === 0 && pcm.byteLength === pcm.buffer.byteLength ? pcm : pcm.slice();
        target.postMessage({ type: "push", pcm: chunk }, [chunk.buffer]);
      },
      finish(): void {
        target.postMessage({ type: "finish" });
      },
    },
    transcript: { committed, partial, full },
  };
}
