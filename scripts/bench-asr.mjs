// Бенчмарк tinyasr: загрузка модели, создание сессии и скорость обработки речи.
// Запуск: node scripts/bench-asr.mjs <путь к speech.f32>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const PROJECT_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const MODELS_DIR = join(PROJECT_ROOT, ".tmp-models");
const speechPath = process.argv[2];
const wasmPath = process.argv[3] ?? join(PROJECT_ROOT, "public/vendor/tinyasr.wasm");
if (!speechPath) {
  console.error("Укажите путь к speech.f32");
  process.exit(1);
}

const writeBytes = (x, bytes) => {
  const pointer = x.tinyasr_alloc(bytes.length);
  new Uint8Array(x.memory.buffer, pointer, bytes.length).set(bytes);
  return [pointer, bytes.length];
};
const writeCString = (x, text) => writeBytes(x, new TextEncoder().encode(`${text}\0`));
const readCString = (x, pointer) => {
  if (!pointer) return "";
  const memory = new Uint8Array(x.memory.buffer);
  let end = pointer;
  while (memory[end] !== 0) end += 1;
  return new TextDecoder().decode(memory.subarray(pointer, end));
};

let t = performance.now();
console.log("wasm:", wasmPath);
const wasmBytes = readFileSync(wasmPath);
const { instance } = await WebAssembly.instantiate(wasmBytes, { env: { now: () => performance.now() / 1000 } });
const x = instance.exports;
console.log("instantiate:", Math.round(performance.now() - t), "ms");

t = performance.now();
const asr = readFileSync(join(MODELS_DIR, "en-ru-uk.tzf"));
const vad = readFileSync(join(MODELS_DIR, "silero_vad.onnx"));
const [asrP, asrL] = writeBytes(x, asr);
const [vadP, vadL] = writeBytes(x, vad);
const [errP] = writeBytes(x, new Uint8Array(256));
const models = x.tinyasr_load(asrP, asrL, vadP, vadL, errP, 256);
console.log("tinyasr_load:", Math.round(performance.now() - t), "ms, err:", JSON.stringify(readCString(x, errP)));
if (!models) process.exit(1);

t = performance.now();
// Сессия v10 принимает ровно один язык, ошибка возвращается в буфере.
const [langP, langL] = writeCString(x, "ru");
const sessionErrP = x.tinyasr_alloc(512);
new Uint8Array(x.memory.buffer, sessionErrP, 512)[0] = 0;
const s1 = x.tinyasr_session_new(models, langP, x.tinyasr_clock(), 1, 0, sessionErrP, 512);
console.log("session_new (1-я):", Math.round(performance.now() - t), "ms, err:", JSON.stringify(readCString(x, sessionErrP)));
x.tinyasr_session_free(s1);

t = performance.now();
const s2 = x.tinyasr_session_new(models, langP, x.tinyasr_clock(), 1, 0, sessionErrP, 512);
console.log("session_new (2-я):", Math.round(performance.now() - t), "ms");

const speech = new Float32Array(readFileSync(speechPath).buffer.slice(0));
console.log("длительность речи:", (speech.length / 16000).toFixed(2), "с");

t = performance.now();
let events = 0;
let firstEventMs = null;
const chunk = new Float32Array(640);
const pushStart = performance.now();
const pushTimes = [];
for (let offset = 0; offset + 640 <= speech.length; offset += 640) {
  chunk.set(speech.subarray(offset, offset + 640));
  const chunkStart = performance.now();
  const [p, l] = writeBytes(x, new Uint8Array(chunk.buffer));
  const result = x.tinyasr_session_push(s2, p, 640);
  x.tinyasr_dealloc(p, l);
  pushTimes.push(performance.now() - chunkStart);
  const json = readCString(x, result);
  if (json) {
    events += 1;
    if (firstEventMs === null) firstEventMs = performance.now() - pushStart;
  }
}
const pushTotal = performance.now() - pushStart;
x.tinyasr_session_free(s2);
x.tinyasr_dealloc(sessionErrP, 512);
x.tinyasr_dealloc(langP, langL);
const slowChunks = pushTimes.map((ms, i) => ({ i, ms })).filter((c) => c.ms > 50);
pushTimes.sort((a, b) => a - b);
console.log("push всего:", Math.round(pushTotal), "ms на", (speech.length / 16000).toFixed(2), "с аудио (RTF", (pushTotal / 1000 / (speech.length / 16000)).toFixed(2) + ")");
console.log("на чанк 40мс: median", pushTimes[Math.floor(pushTimes.length / 2)].toFixed(1), "ms, max", pushTimes[pushTimes.length - 1].toFixed(1), "ms");
console.log("медленных чанков (>50ms):", slowChunks.length, "из", pushTimes.length, "| первые:", JSON.stringify(slowChunks.slice(0, 8).map((c) => `#${c.i}:${Math.round(c.ms)}ms`)));
console.log("первое событие через:", firstEventMs === null ? "нет" : Math.round(firstEventMs) + " ms", "| событий:", events);
