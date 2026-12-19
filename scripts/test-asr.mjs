// Дымовой тест конвейера tinyasr вне приложения: проверяет, что wasm
// инстанцируется с нашими импортами, модели грузятся, а стриминговая сессия
// принимает аудио и отдает события. Запуск: node scripts/test-asr.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";

const SCRIPT_DIR = fileURLToPath(new URL(".", import.meta.url));
const PROJECT_ROOT = join(SCRIPT_DIR, "..");
const MODELS_DIR = join(PROJECT_ROOT, ".tmp-models");
const BASE_URL = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";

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
console.log("модели:", asr.length, "и", vad.length, "байт");

const [asrPointer, asrLength] = writeBytes(x, asr);
const [vadPointer, vadLength] = writeBytes(x, vad);
const [errorPointer, errorLength] = writeBytes(x, new Uint8Array(256));
const models = x.tinyasr_load(asrPointer, asrLength, vadPointer, vadLength, errorPointer, errorLength);
console.log("ошибка загрузки:", JSON.stringify(readCString(x, errorPointer)));
if (!models) {
  console.error("модель не загрузилась");
  process.exit(1);
}
console.log("chunk_ms:", x.tinyasr_chunk_ms(models), "языков в модели:", x.tinyasr_lang_count(models));

const [langsPointer] = writeCString(x, "ru,en");
const [startLangPointer] = writeCString(x, "ru");
const session = x.tinyasr_session_new(models, langsPointer, startLangPointer, x.tinyasr_clock(), 1, 0);
console.log("session ptr:", session);
if (!session) {
  console.error("сессия не создалась");
  process.exit(1);
}

// Пять секунд тишины порциями по 640 семплов (40 мс).
const silence = new Float32Array(640);
for (let i = 0; i < 125; i += 1) {
  const [pointer, length] = writeBytes(x, new Uint8Array(silence.buffer));
  const result = x.tinyasr_session_push(session, pointer, 640);
  x.tinyasr_dealloc(pointer, length);
  const json = readCString(x, result);
  if (json) console.log("push events:", json);
}
console.log("finish events:", readCString(x, x.tinyasr_session_finish(session)));
x.tinyasr_session_free(session);
x.tinyasr_free(models);
console.log("OK: конвейер работает");
