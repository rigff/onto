// Клиент определения языка на странице: держит один воркер tinylid,
// лениво загружает tinylid.bin и сериализует запросы. Ошибки загрузки не
// ломают распознавание: detectLanguage вернет null, и язык не переключится.

import { loadModelBytes } from "../api/voice";
import {
  createLidWorker,
  terminateEngineWorker,
  type LanguageProbability,
  type LidWorkerEvent,
} from "./asr-worker-host";
import { TINYLID_MODEL_FILE } from "./voice-models";

export interface LanguageDetection {
  speechSamples: number;
  top: LanguageProbability[] | null;
}

let lidWorker: Worker | null = null;
let readyPromise: Promise<void> | null = null;
let pendingReady: { resolve: () => void; reject: (error: Error) => void } | null = null;
let nextRequestId = 0;
const pendingDetections = new Map<number, (detection: LanguageDetection | null) => void>();

function onLidEvent(event: LidWorkerEvent): void {
  if (event.type === "ready") {
    pendingReady?.resolve();
    pendingReady = null;
    return;
  }
  if (event.type === "probs") {
    const resolve = pendingDetections.get(event.id);
    pendingDetections.delete(event.id);
    resolve?.({ speechSamples: event.speechSamples, top: event.top });
    return;
  }
  const initFailure = pendingReady;
  if (initFailure) {
    pendingReady = null;
    initFailure.reject(new Error(event.message));
  } else {
    console.error("[onto] Ошибка определения языка:", event.message);
    if (lidWorker) terminateEngineWorker(lidWorker);
    lidWorker = null;
    readyPromise = null;
  }
  for (const resolve of pendingDetections.values()) resolve(null);
  pendingDetections.clear();
}

/** Загружает tinylid.bin и поднимает воркер; повторяет попытку после ошибки. */
export function ensureLidReady(): Promise<void> {
  if (readyPromise) return readyPromise;
  const attempt = (async () => {
    const model = await loadModelBytes(TINYLID_MODEL_FILE);
    const worker = createLidWorker(onLidEvent);
    lidWorker = worker;
    await new Promise<void>((resolve, reject) => {
      pendingReady = { resolve, reject };
      worker.postMessage({ type: "init", model }, [model]);
    });
  })();
  readyPromise = attempt;
  attempt.catch(() => {
    if (readyPromise !== attempt) return;
    readyPromise = null;
    if (lidWorker) terminateEngineWorker(lidWorker);
    lidWorker = null;
  });
  return attempt;
}

/** Язык по накопленным чанкам записи; null - LID недоступен или ошибка. */
export async function detectLanguage(chunks: Float32Array[], sec: number): Promise<LanguageDetection | null> {
  try {
    await ensureLidReady();
  } catch {
    return null;
  }
  const worker = lidWorker;
  if (!worker) return null;
  const id = ++nextRequestId;
  return new Promise((resolve) => {
    pendingDetections.set(id, resolve);
    worker.postMessage({ type: "detect", id, sec, chunks });
  });
}
