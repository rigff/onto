// Дымовой тест конвейера tinyasr v10 вне приложения: проверяет, что wasm
// инстанцируется с нашими импортами, модели и tinylid грузятся, а
// стриминговая сессия с одним языком принимает аудио и отдает события.
// Запуск: node scripts/test-asr.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";

const SCRIPT_DIR = fileURLToPath(new URL(".", import.meta.url));
const PROJECT_ROOT = join(SCRIPT_DIR, "..");
const MODELS_DIR = join(PROJECT_ROOT, ".tmp-models");
const BASE_URL = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";
const BEAM = 1;
const SESSION_ERROR_LENGTH = 512;

mkdirSync(MODELS_DIR, { recursive: true });

async function downloadIfMissing(name) {
  const local = join(MODELS_DIR, name);
  if (existsSync(local)) return readFileSync(local);
  console.log(`скачиваю ${name}...`);
  const response = await fetch(`${BASE_URL}/${name}.gz`);
  if (!response.ok) throw new Error(`HTTP ${response.status} для ${name}`);
  const bytes = gunzipSync(new Uint8Array(await response.arrayBuffer()));
  writeFileSync(local, bytes);
  return bytes;
}

function writeBytes(exports, bytes) {
  const pointer = exports.tinyasr_alloc(bytes.length);
  new Uint8Array(exports.memory.buffer, pointer, bytes.length).set(bytes);
  return [pointer, bytes.length];
}

function writeCString(exports, text) {
  return writeBytes(exports, new TextEncoder().encode(`${text}\0`));
}

function readCString(exports, pointer) {
  if (!pointer) return "";
  const memory = new Uint8Array(exports.memory.buffer);
  let end = pointer;
  while (memory[end] !== 0) end += 1;
  return new TextDecoder().decode(memory.subarray(pointer, end));
}

const wasmBytes = readFileSync(join(PROJECT_ROOT, "public/vendor/tinyasr.wasm"));
const { instance } = await WebAssembly.instantiate(wasmBytes, {
  env: { now: () => performance.now() / 1000 },
});
const x = instance.exports;

console.log("версия tinyasr:", x.tinyasr_version());
const asr = await downloadIfMissing("en-ru-uk.tzf");
const vad = await downloadIfMissing("silero_vad.onnx");
const lid = await downloadIfMissing("tinylid.bin");
console.log("модели:", asr.length, ",", vad.length, "и", lid.length, "байт");

const [asrPointer, asrLength] = writeBytes(x, asr);
const [vadPointer, vadLength] = writeBytes(x, vad);
const [errorPointer, errorLength] = writeBytes(x, new Uint8Array(256));
const models = x.tinyasr_load(asrPointer, asrLength, vadPointer, vadLength, errorPointer, errorLength);
console.log("ошибка загрузки:", JSON.stringify(readCString(x, errorPointer)));
if (!models) {
  console.error("модель не загрузилась");
  process.exit(1);
}
const languages = [];
for (let index = 0; index < x.tinyasr_lang_count(models); index += 1) {
  languages.push(readCString(x, x.tinyasr_lang(models, index)));
}
console.log("chunk_ms:", x.tinyasr_chunk_ms(models), "языки модели:", languages.join(","));

// Одна сессия - ровно один язык; список языков теперь ошибка.
const [langPointer, langLength] = writeCString(x, "ru");
const sessionError = x.tinyasr_alloc(SESSION_ERROR_LENGTH);
new Uint8Array(x.memory.buffer, sessionError, SESSION_ERROR_LENGTH)[0] = 0;
const session = x.tinyasr_session_new(
  models,
  langPointer,
  x.tinyasr_clock(),
  BEAM,
  0,
  sessionError,
  SESSION_ERROR_LENGTH,
);
console.log("session ptr:", session, "ошибка:", JSON.stringify(readCString(x, sessionError)));
x.tinyasr_dealloc(sessionError, SESSION_ERROR_LENGTH);
x.tinyasr_dealloc(langPointer, langLength);
if (!session) {
  console.error("сессия не создалась");
  process.exit(1);
}

// Пять секунд тишины порциями по 640 семплов (40 мс).
const silence = new Float32Array(640);
for (let index = 0; index < 125; index += 1) {
  const [pointer, length] = writeBytes(x, new Uint8Array(silence.buffer));
  const result = x.tinyasr_session_push(session, pointer, 640);
  x.tinyasr_dealloc(pointer, length);
  const json = readCString(x, result);
  if (json) console.log("push events:", json);
}
console.log("finish events:", readCString(x, x.tinyasr_session_finish(session)));
x.tinyasr_session_free(session);

// tinylid: загрузка модели определения языка и предсказание на секунде тишины.
const lidModelPointer = x.tinylid_alloc(lid.length);
new Uint8Array(x.memory.buffer, lidModelPointer, lid.length).set(lid);
const lidModel = x.tinylid_load(lidModelPointer, lid.length);
x.tinylid_dealloc(lidModelPointer, lid.length);
if (!lidModel) {
  console.error("tinylid не загрузился");
  process.exit(1);
}
const lidCount = x.tinylid_num_languages(lidModel);
const sampleCount = 16000;
const audioPointer = x.tinylid_alloc(sampleCount * 4);
const probsPointer = x.tinylid_alloc(lidCount * 4);
const predictCode = x.tinylid_predict(lidModel, audioPointer, sampleCount, 16000, 0, probsPointer);
console.log("tinylid языков:", lidCount, "predict rc:", predictCode);
x.tinylid_dealloc(audioPointer, sampleCount * 4);
x.tinylid_dealloc(probsPointer, lidCount * 4);
x.tinylid_free(lidModel);

x.tinyasr_free(models);
console.log("OK: конвейер работает");
