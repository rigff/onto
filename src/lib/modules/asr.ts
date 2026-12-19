// Распознавание речи через tinyasr: главный поток окна только загружает
// модели по IPC и держит интерфейс, а движок и инференс живут в asr-worker.
// Слова в событиях tinyasr несут свои пробелы внутри text, поэтому текст
// склеивается по правилам демо (см. renderWords в asr-worker).

import { ref, watch, type Ref } from "vue";

import { describeError } from "../api/call";
import { downloadVoiceModel, loadModelBytes, voiceModelStatus } from "../api/voice";
import { createAsrWorker, terminateAsrWorker, type AsrWorkerEvent } from "./asr-worker-host";
import { engineLanguagesForModel, selectedVoiceModel, VAD_MODEL_FILE } from "./voice-models";

let worker: Worker | null = null;
let modelsPromise: Promise<void> | null = null;
let pendingReady: { resolve: () => void; reject: (error: Error) => void } | null = null;
let activeTranscript: LiveTranscript | null = null;
let loadedModelCode: string | null = null;
// Номер поколения движка: смена модели обрывает загрузку прежней модели.
let engineGeneration = 0;
// Номер текущей диктовки: запоздалые события прошлой отбрасываются.
let nextSessionId = 0;
let activeSessionId = 0;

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
  if (event.type === "transcript") {
    // Финал прошлой диктовки, пришедший после старта новой, не должен
    // возвращать старый текст в поле ввода.
    if (!activeTranscript || event.session !== activeSessionId) return;
    activeTranscript.committed.value = event.update.committed;
    activeTranscript.partial.value = event.update.partial;
    activeTranscript.full.value = event.update.full;
  }
}

/** Останавливает движок: при смене модели его байты и потоки устарели. */
function resetEngine(): void {
  engineGeneration += 1;
  if (pendingReady) {
    pendingReady.reject(new Error("Голосовая модель сменилась"));
    pendingReady = null;
  }
  if (worker) {
    terminateAsrWorker(worker);
    worker = null;
  }
  modelsPromise = null;
  loadedModelCode = null;
}

/** Загружает выбранную модель (скачивая при первом использовании) в воркер. */
export function ensureAsrReady(onProgress?: (message: string) => void): Promise<void> {
  const code = selectedVoiceModel.value;
  if (loadedModelCode !== null && loadedModelCode !== code) resetEngine();
  if (!modelsPromise) {
    const generation = engineGeneration;
    const loading = loadSelectedModel(code, generation, onProgress).catch((error) => {
      // Сброс позволяет повторить попытку после исправления причины ошибки.
      if (modelsPromise === loading) modelsPromise = null;
      throw new Error(describeError(error));
    });
    modelsPromise = loading;
  }
  return modelsPromise;
}

async function loadSelectedModel(
  code: string,
  generation: number,
  onProgress?: (message: string) => void,
): Promise<void> {
  const status = await voiceModelStatus();
  ensureGeneration(generation);
  if (!status.vadReady || !status.installed.includes(code)) {
    onProgress?.("Скачивание моделей распознавания речи...");
    await downloadVoiceModel(code);
    ensureGeneration(generation);
  }
  onProgress?.("Загрузка модели в память...");
  const [asrBuffer, vadBuffer] = await Promise.all([
    loadModelBytes(`${code}.tzf`),
    loadModelBytes(VAD_MODEL_FILE),
  ]);
  ensureGeneration(generation);
  const target = ensureWorker();
  const ready = new Promise<void>((resolve, reject) => {
    pendingReady = { resolve, reject };
  });
  const { langs, startLang } = engineLanguagesForModel(code);
  target.postMessage(
    { type: "init", asr: asrBuffer, vad: vadBuffer, langs, startLang },
    [asrBuffer, vadBuffer],
  );
  await ready;
  loadedModelCode = code;
}

function ensureGeneration(generation: number): void {
  if (generation !== engineGeneration) {
    throw new Error("Голосовая модель сменилась");
  }
}

/**
 * Заранее грузит модель в воркер, если файлы уже скачаны: первое включение
 * микрофона не ждет чтения 40 МБ и инициализации движка. Если модели нет,
 * ничего не скачиваем - это случится при первом запуске записи.
 */
export function prewarmAsr(): void {
  void voiceModelStatus()
    .then((status) => {
      const code = selectedVoiceModel.value;
      if (status.vadReady && status.installed.includes(code)) return ensureAsrReady();
      return undefined;
    })
    .catch(() => {
      // Прогрев не критичен: при нажатии на микрофон попробуем еще раз.
    });
}

// Смена модели пересоздает движок: прежние байты и потоки-помощники больше
// не нужны; новую модель сразу прогреваем, если она уже скачана.
watch(selectedVoiceModel, () => {
  resetEngine();
  prewarmAsr();
});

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
  activeSessionId = ++nextSessionId;
  activeTranscript = { committed, partial, full };
  target.postMessage({ type: "start", session: activeSessionId });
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
