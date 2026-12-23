// Web Worker распознавания tinyasr v10: движок, многопоточные помощники и
// инференс живут здесь. Главный поток окна не блокируется, а wasm-атомики
// (memory.atomic.wait внутри потоковой сборки) допустимы только вне окна.
// Одна сессия - один язык; смена языка приходит как replay накопленных чанков.

import { TranscriptState } from "./asr-transcript";
import {
  getEngineThreads,
  loadTinyAsrWasm,
  readCString,
  writeBytes,
  writeCString,
  type HelperSpawnRequest,
  type TinyAsrExports,
} from "./tinyasr-wasm";

const BEAM = 1;
const LOAD_ERROR_LENGTH = 256;
const SESSION_ERROR_LENGTH = 512;

type WorkerRequest =
  | { type: "init"; asr: ArrayBuffer; vad: ArrayBuffer }
  | { type: "start"; session: number; lang: string }
  | { type: "replay"; session: number; lang: string; chunks: Float32Array[] }
  | { type: "push"; pcm: Float32Array }
  | { type: "finish" }
  | { type: "helpersReady" }
  | { type: "helpersFailed"; message: string };

// Минимальный тип области воркера: lib webworker не подключаем, он конфликтует с DOM.
interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

let wasm: TinyAsrExports | null = null;
let modelsPointer = 0;
let sessionPointer = 0;
// Номер текущей диктовки: по нему главный поток отбрасывает запоздалые
// события прошлой сессии, которые могли прийти после старта новой.
let session = 0;
const transcriptState = new TranscriptState();
let helpersWaiter: { resolve: () => void; reject: (error: Error) => void } | null = null;

scope.onmessage = (event: MessageEvent) => {
  const request = event.data as WorkerRequest;
  switch (request.type) {
    case "init":
      void handleInit(request.asr, request.vad);
      break;
    case "start":
      handleStart(request.session, request.lang);
      break;
    case "replay":
      handleReplay(request.session, request.lang, request.chunks);
      break;
    case "push":
      handlePush(request.pcm);
      break;
    case "finish":
      handleFinish();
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

async function handleInit(asr: ArrayBuffer, vad: ArrayBuffer): Promise<void> {
  try {
    wasm = await loadTinyAsrWasm(spawnHelpers);
    const asrBytes = new Uint8Array(asr);
    const vadBytes = new Uint8Array(vad);
    const asrPointer = writeBytes(wasm, asrBytes);
    const vadPointer = writeBytes(wasm, vadBytes);
    const errorPointer = wasm.tinyasr_alloc(LOAD_ERROR_LENGTH);
    modelsPointer = wasm.tinyasr_load(
      asrPointer,
      asrBytes.length,
      vadPointer,
      vadBytes.length,
      errorPointer,
      LOAD_ERROR_LENGTH,
    );
    wasm.tinyasr_dealloc(asrPointer, asrBytes.length);
    wasm.tinyasr_dealloc(vadPointer, vadBytes.length);
    const errorText = readCString(wasm, errorPointer);
    wasm.tinyasr_dealloc(errorPointer, LOAD_ERROR_LENGTH);
    if (!modelsPointer) {
      throw new Error(`Модель не загрузилась: ${errorText || "неизвестная причина"}`);
    }
    if (getEngineThreads() > 1) {
      wasm.tinyasr_set_parallel_for(modelsPointer, wasm.tinyasr_web_parallel_for(), 0, getEngineThreads());
    }
    scope.postMessage({
      type: "ready",
      threads: getEngineThreads(),
      languages: readModelLanguages(wasm, modelsPointer),
    });
  } catch (error) {
    postError(error instanceof Error ? error.message : String(error));
  }
}

function readModelLanguages(engine: TinyAsrExports, models: number): string[] {
  const count = engine.tinyasr_lang_count(models);
  const languages: string[] = [];
  for (let index = 0; index < count; index++) {
    languages.push(readCString(engine, engine.tinyasr_lang(models, index)));
  }
  return languages;
}

/** Помощников порождает страница: вложенные воркеры в Chromium не работают. */
function spawnHelpers(request: HelperSpawnRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    helpersWaiter = { resolve, reject };
    scope.postMessage({ type: "spawnHelpers", request });
  });
}

function handleStart(sessionId: number, lang: string): void {
  if (!wasm || !modelsPointer) {
    postError("Модель распознавания еще не загружена");
    return;
  }
  session = sessionId;
  transcriptState.reset();
  if (openSession(lang)) sync();
}

function handleReplay(sessionId: number, lang: string, chunks: Float32Array[]): void {
  if (!wasm || !modelsPointer) {
    postError("Модель распознавания еще не загружена");
    return;
  }
  session = sessionId;
  transcriptState.reset();
  if (!openSession(lang)) return;
  for (const chunk of chunks) pushChunk(chunk);
  sync();
}

function openSession(lang: string): boolean {
  if (!wasm) return false;
  if (sessionPointer) {
    wasm.tinyasr_session_free(sessionPointer);
    sessionPointer = 0;
  }
  const [langPointer, langLength] = writeCString(wasm, lang);
  const errorPointer = wasm.tinyasr_alloc(SESSION_ERROR_LENGTH);
  sessionPointer = wasm.tinyasr_session_new(
    modelsPointer,
    langPointer,
    wasm.tinyasr_clock(),
    BEAM,
    0,
    errorPointer,
    SESSION_ERROR_LENGTH,
  );
  const errorText = readCString(wasm, errorPointer);
  wasm.tinyasr_dealloc(errorPointer, SESSION_ERROR_LENGTH);
  wasm.tinyasr_dealloc(langPointer, langLength);
  if (!sessionPointer) {
    postError(`Не удалось создать сессию распознавания: ${errorText || "неизвестная причина"}`);
    return false;
  }
  return true;
}

function pushChunk(pcm: Float32Array): void {
  if (!wasm || !sessionPointer) return;
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const pointer = writeBytes(wasm, bytes);
  const result = wasm.tinyasr_session_push(sessionPointer, pointer, pcm.length);
  wasm.tinyasr_dealloc(pointer, bytes.length);
  transcriptState.drain(readCString(wasm, result));
}

function handlePush(pcm: Float32Array): void {
  pushChunk(pcm);
  sync();
}

function handleFinish(): void {
  if (!wasm || !sessionPointer) return;
  const result = wasm.tinyasr_session_finish(sessionPointer);
  transcriptState.drain(readCString(wasm, result));
  wasm.tinyasr_session_free(sessionPointer);
  sessionPointer = 0;
  transcriptState.clearOpenWords();
  sync();
  scope.postMessage({ type: "finished" });
}

function sync(): void {
  scope.postMessage({ type: "transcript", session, update: transcriptState.snapshot() });
}
