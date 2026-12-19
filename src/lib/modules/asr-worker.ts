// Web Worker распознавания tinyasr: движок, многопоточные помощники и
// инференс живут здесь. Главный поток окна не блокируется, а wasm-атомики
// (memory.atomic.wait внутри потоковой сборки) допустимы только вне окна.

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

interface RecognizedWord {
  text: string;
  start?: number;
  end?: number;
  /** join=true: слово крепится к предыдущему без пробела (слоги, знаки). */
  join?: boolean;
}

interface RecognizerEvent {
  type: string;
  words?: RecognizedWord[];
  open?: RecognizedWord[];
  tail?: RecognizedWord[];
}

type WorkerRequest =
  | { type: "init"; asr: ArrayBuffer; vad: ArrayBuffer; langs: string; startLang: string }
  | { type: "start"; session: number }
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
// Языки загруженной модели задает главный поток по коду файла tinyasr.
let modelLangs = "";
let modelStartLang = "";
// Номер текущей диктовки: по нему главный поток отбрасывает запоздалые
// события прошлой сессии, которые могли прийти после старта новой.
let session = 0;
let committedWords: RecognizedWord[] = [];
let openWords: RecognizedWord[] = [];
let tailWords: RecognizedWord[] = [];
let helpersWaiter: { resolve: () => void; reject: (error: Error) => void } | null = null;

scope.onmessage = (event: MessageEvent) => {
  const request = event.data as WorkerRequest;
  switch (request.type) {
    case "init":
      void handleInit(request.asr, request.vad, request.langs, request.startLang);
      break;
    case "start":
      handleStart(request.session);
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

async function handleInit(
  asr: ArrayBuffer,
  vad: ArrayBuffer,
  langs: string,
  startLang: string,
): Promise<void> {
  try {
    modelLangs = langs;
    modelStartLang = startLang;
    wasm = await loadTinyAsrWasm(spawnHelpers);
    const asrBytes = new Uint8Array(asr);
    const vadBytes = new Uint8Array(vad);
    const asrPointer = writeBytes(wasm, asrBytes);
    const vadPointer = writeBytes(wasm, vadBytes);
    const errorPointer = wasm.tinyasr_alloc(256);
    modelsPointer = wasm.tinyasr_load(
      asrPointer,
      asrBytes.length,
      vadPointer,
      vadBytes.length,
      errorPointer,
      256,
    );
    wasm.tinyasr_dealloc(asrPointer, asrBytes.length);
    wasm.tinyasr_dealloc(vadPointer, vadBytes.length);
    const errorText = readCString(wasm, errorPointer);
    wasm.tinyasr_dealloc(errorPointer, 256);
    if (!modelsPointer) {
      throw new Error(`Модель не загрузилась: ${errorText || "неизвестная причина"}`);
    }
    if (getEngineThreads() > 1) {
      wasm.tinyasr_set_parallel_for(modelsPointer, wasm.tinyasr_web_parallel_for(), 0, getEngineThreads());
    }
    scope.postMessage({ type: "ready", threads: getEngineThreads() });
  } catch (error) {
    scope.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
}

/** Помощников порождает страница: вложенные воркеры в Chromium не работают. */
function spawnHelpers(request: HelperSpawnRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    helpersWaiter = { resolve, reject };
    scope.postMessage({ type: "spawnHelpers", request });
  });
}

function handleStart(sessionId: number): void {
  if (!wasm || !modelsPointer) {
    scope.postMessage({ type: "error", message: "Модель распознавания еще не загружена" });
    return;
  }
  session = sessionId;
  committedWords = [];
  openWords = [];
  tailWords = [];
  const langsPointer = writeCString(wasm, modelLangs);
  const startLangPointer = writeCString(wasm, modelStartLang);
  sessionPointer = wasm.tinyasr_session_new(
    modelsPointer,
    langsPointer,
    startLangPointer,
    wasm.tinyasr_clock(),
    BEAM,
    0,
  );
  wasm.tinyasr_dealloc(langsPointer, modelLangs.length + 1);
  wasm.tinyasr_dealloc(startLangPointer, modelStartLang.length + 1);
  if (!sessionPointer) {
    scope.postMessage({ type: "error", message: "Не удалось создать сессию распознавания" });
    return;
  }
  sync();
}

function handlePush(pcm: Float32Array): void {
  if (!wasm || !sessionPointer) return;
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const pointer = writeBytes(wasm, bytes);
  const result = wasm.tinyasr_session_push(sessionPointer, pointer, pcm.length);
  wasm.tinyasr_dealloc(pointer, bytes.length);
  drain(readCString(wasm, result));
  sync();
}

function handleFinish(): void {
  if (!wasm || !sessionPointer) return;
  const result = wasm.tinyasr_session_finish(sessionPointer);
  drain(readCString(wasm, result));
  wasm.tinyasr_session_free(sessionPointer);
  sessionPointer = 0;
  openWords = [];
  tailWords = [];
  sync();
  scope.postMessage({ type: "finished" });
}

function sync(): void {
  scope.postMessage({
    type: "transcript",
    session,
    update: {
      committed: renderWords(committedWords),
      partial: renderWords([...openWords, ...tailWords]),
      full: renderWords([...committedWords, ...openWords, ...tailWords]),
    },
  });
}

function applyEvent(event: RecognizerEvent): void {
  if (event.type === "commit" && event.words) {
    committedWords.push(...event.words);
    openWords = [];
    tailWords = [];
  }
  if (event.type === "partial") {
    openWords = event.open ?? [];
    tailWords = event.tail ?? [];
  }
  if (event.type === "replace" && event.words) {
    committedWords.length = 0;
    committedWords.push(...event.words);
    openWords = [];
    tailWords = [];
  }
}

function drain(json: string): void {
  if (!json.trim()) return;
  try {
    for (const event of JSON.parse(json) as RecognizerEvent[]) {
      applyEvent(event);
    }
  } catch {
    // Битый JSON от движка не должен ронять воркер.
  }
}

/**
 * Склейка слов в текст по правилам официального демо tinyasr: пробел перед
 * каждым словом, кроме первого в строке и слов с join (текст в word.text
 * пробелов не содержит). Токены "\n" и "\n\n" вставляются как переносы.
 */
function renderWords(words: RecognizedWord[]): string {
  let text = "";
  let atLineStart = true;
  for (const word of words) {
    if (word.text === "\n" || word.text === "\n\n") {
      text += word.text;
      atLineStart = true;
      continue;
    }
    if (!atLineStart && !word.join) {
      text += " ";
    }
    text += word.text;
    atLineStart = false;
  }
  return text;
}
