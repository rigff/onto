// Web Worker определения языка tinylid: свой wasm-instance и свои помощники,
// чтобы распознавание речи не ждало предсказание языка. Получает накопленные
// чанки 16 кГц PCM, отбирает речь и возвращает топ языков с вероятностями.

import { speechOnly } from "./asr-speech";
import {
  getEngineThreads,
  loadTinyAsrWasm,
  readCString,
  type HelperSpawnRequest,
  type TinyAsrExports,
} from "./tinyasr-wasm";

const SAMPLE_RATE = 16000;
const TOP_LANGUAGES = 5;

type WorkerRequest =
  | { type: "init"; model: ArrayBuffer }
  | { type: "detect"; id: number; sec: number; chunks: Float32Array[] }
  | { type: "helpersReady" }
  | { type: "helpersFailed"; message: string };

// Минимальный тип области воркера: lib webworker не подключаем, он конфликтует с DOM.
interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

let wasm: TinyAsrExports | null = null;
let lidPointer = 0;
let lidLanguageCount = 0;
let lidLanguages: string[] = [];
let helpersWaiter: { resolve: () => void; reject: (error: Error) => void } | null = null;

scope.onmessage = (event: MessageEvent) => {
  const request = event.data as WorkerRequest;
  switch (request.type) {
    case "init":
      void handleInit(request.model);
      break;
    case "detect":
      handleDetect(request.id, request.sec, request.chunks);
      break;
    case "helpersReady":
      helpersWaiter?.resolve();
      helpersWaiter = null;
      break;
    case "helpersFailed":
      helpersWaiter?.reject(new Error(request.message));
      helpersWaiter = null;
      break;
  }
};

function postError(message: string): void {
  scope.postMessage({ type: "error", message });
}

async function handleInit(model: ArrayBuffer): Promise<void> {
  try {
    wasm = await loadTinyAsrWasm(spawnHelpers);
    const modelBytes = new Uint8Array(model);
    const modelPointer = wasm.tinylid_alloc(modelBytes.length);
    new Uint8Array(wasm.memory.buffer, modelPointer, modelBytes.length).set(modelBytes);
    lidPointer = wasm.tinylid_load(modelPointer, modelBytes.length);
    wasm.tinylid_dealloc(modelPointer, modelBytes.length);
    if (!lidPointer) {
      throw new Error("Модель определения языка не загрузилась");
    }
    lidLanguageCount = wasm.tinylid_num_languages(lidPointer);
    lidLanguages = [];
    for (let index = 0; index < lidLanguageCount; index++) {
      lidLanguages.push(readCString(wasm, wasm.tinylid_language(lidPointer, index)));
    }
    if (getEngineThreads() > 1) {
      wasm.tinylid_set_parallel_for(lidPointer, wasm.tinyasr_web_parallel_for(), 0, getEngineThreads());
    }
    scope.postMessage({ type: "ready", threads: getEngineThreads() });
  } catch (error) {
    postError(error instanceof Error ? error.message : String(error));
  }
}

/** Помощников порождает страница: вложенные воркеры в Chromium не работают. */
function spawnHelpers(request: HelperSpawnRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    helpersWaiter = { resolve, reject };
    scope.postMessage({ type: "spawnHelpers", request });
  });
}

function handleDetect(id: number, sec: number, chunks: Float32Array[]): void {
  if (!wasm || !lidPointer) {
    scope.postMessage({ type: "probs", id, speechSamples: 0, top: null });
    return;
  }
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const audio = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    audio.set(chunk, offset);
    offset += chunk.length;
  }
  const speech = speechOnly(audio);
  const requiredSamples = Math.floor(sec * SAMPLE_RATE);
  if (speech.length < requiredSamples || speech.length === 0) {
    scope.postMessage({ type: "probs", id, speechSamples: speech.length, top: null });
    return;
  }
  const probs = predict(speech.subarray(0, requiredSamples));
  const top = probs
    ? Array.from(probs, (probability, index) => ({ lang: lidLanguages[index] ?? "", p: probability }))
        .sort((left, right) => right.p - left.p)
        .slice(0, TOP_LANGUAGES)
    : null;
  scope.postMessage({ type: "probs", id, speechSamples: speech.length, top });
}

function predict(clip: Float32Array): Float32Array | null {
  if (!wasm || !lidPointer) return null;
  const audioBytes = clip.length * Float32Array.BYTES_PER_ELEMENT;
  const probsBytes = lidLanguageCount * Float32Array.BYTES_PER_ELEMENT;
  const audioPointer = wasm.tinylid_alloc(audioBytes);
  const probsPointer = wasm.tinylid_alloc(probsBytes);
  new Float32Array(wasm.memory.buffer, audioPointer, clip.length).set(clip);
  const predictClip = getEngineThreads() > 1 ? wasm.tinylid_predict_parallel : wasm.tinylid_predict;
  const code = predictClip(lidPointer, audioPointer, clip.length, SAMPLE_RATE, 0, probsPointer);
  const probs =
    code === 0 ? new Float32Array(wasm.memory.buffer, probsPointer, lidLanguageCount).slice() : null;
  wasm.tinylid_dealloc(audioPointer, audioBytes);
  wasm.tinylid_dealloc(probsPointer, probsBytes);
  return probs;
}
