// Загрузка tinyasr.wasm. При cross-origin isolation (COOP/COEP) берется
// многопоточная сборка: общая память + воркеры-помощники (их порождает
// страница: вложенные воркеры в Chromium не работают), иначе откат на
// однопоточную relaxed-SIMD сборку. Бинарники - dkaraush/tinyasr (web/).

import { HELPER_SOURCE, type HelperSpawner, type HelperSpawnRequest, type TinyAsrExports } from "./tinyasr-api";

export { HELPER_SOURCE, type HelperSpawner, type HelperSpawnRequest, type TinyAsrExports };

const VENDOR_DIR = "/vendor";
const MAX_THREADS = 4;
const SPIN_LIMIT = 2000;

let enginePromise: Promise<TinyAsrExports> | null = null;
let engineThreads = 1;

/** Сколько потоков реально работает: 1 - однопоточный откат. */
export function getEngineThreads(): number {
  return engineThreads;
}

/** Инстанцирует движок один раз: многопоточный, либо relaxed, либо обычный. */
export function loadTinyAsrWasm(spawnHelpers?: HelperSpawner): Promise<TinyAsrExports> {
  enginePromise ??= (async () => {
    const threaded = await createThreadedEngine(spawnHelpers).catch(() => null);
    return threaded ?? (await createSingleEngine());
  })();
  return enginePromise;
}

function nowSeconds(): number {
  return performance.now() / 1000;
}

async function fetchBytes(name: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(`${VENDOR_DIR}/${name}`);
    if (!response.ok) return null;
    return response.arrayBuffer();
  } catch {
    return null;
  }
}

async function createSingleEngine(): Promise<TinyAsrExports> {
  const relaxed = await fetchBytes("tinyasr-relaxed.wasm");
  const bytes = relaxed && WebAssembly.validate(relaxed) ? relaxed : await fetchBytes("tinyasr.wasm");
  if (!bytes) {
    throw new Error("Не удалось загрузить tinyasr.wasm");
  }
  const result = await WebAssembly.instantiate(bytes, { env: { now: nowSeconds } });
  return result.instance.exports as unknown as TinyAsrExports;
}

async function createThreadedEngine(spawnHelpers?: HelperSpawner): Promise<TinyAsrExports | null> {
  // Без порождения помощников (главный поток окна) потоки не поднять.
  if (!spawnHelpers) return null;
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer !== "function") return null;
  const threads = Math.min(MAX_THREADS, navigator.hardwareConcurrency || 1);
  if (threads <= 1) return null;
  const bytes = await fetchBytes("tinyasr-mt-relaxed.wasm");
  if (!bytes || !WebAssembly.validate(bytes)) return null;

  try {
    const module = new WebAssembly.Module(bytes);
    const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
    // ctl: 0 - номер шага, 1 - число задач, 2 - следующая задача, 3 - отметки воркеров, 4 - задача, 5 - контекст.
    const control = new Int32Array(new SharedArrayBuffer(64));
    let runTask: TinyAsrExports["tinyasr_web_task"] | null = null;
    const helperCount = threads - 1;

    // Диспетчер parallel-шагов (портирован из демо). Выполняется в Worker:
    // только там разрешен Atomics.wait (внутри потоки движка тоже его ждут).
    const parallelFor = (count: number, task: number, context: number): void => {
      control[1] = count;
      control[4] = task;
      control[5] = context;
      Atomics.store(control, 2, 0);
      Atomics.store(control, 3, 0);
      Atomics.add(control, 0, 1);
      Atomics.notify(control, 0);
      for (;;) {
        const index = Atomics.add(control, 2, 1);
        if (index >= count) break;
        runTask?.(task, context, index);
      }
      for (let spin = 0, done = 0; (done = Atomics.load(control, 3)) < helperCount; spin++) {
        if (spin > SPIN_LIMIT) Atomics.wait(control, 3, done, 1);
      }
    };

    const instance = new WebAssembly.Instance(module, {
      env: { memory, now: nowSeconds, parallel_for: parallelFor },
    });
    // У mt-сборки memory импортируется, а не экспортируется, а объект
    // exports заморожен: собираем копию экспортов и добавляем память вручную.
    const raw = instance.exports as unknown as Omit<TinyAsrExports, "memory"> & {
      __tls_size: { value: number };
    };
    const exports = { ...raw, memory } as TinyAsrExports & { __tls_size: { value: number } };
    runTask = exports.tinyasr_web_task;

    const stackSize = 1 << 20;
    const tlsSize = exports.__tls_size.value;
    const tops: number[] = [];
    const tls: number[] = [];
    for (let index = 0; index < helperCount; index++) {
      tops.push(exports.tinyasr_alloc(stackSize) + stackSize);
      tls.push(exports.tinyasr_alloc(tlsSize));
    }
    await spawnHelpers({ mod: module, memory, control, tops, tls, spin: SPIN_LIMIT });
    engineThreads = helperCount + 1;
    return exports;
  } catch {
    return null;
  }
}

/** Копирует байты в память wasm; возвращает указатель. Вызывающий освобождает. */
export function writeBytes(wasm: TinyAsrExports, bytes: Uint8Array): number {
  const pointer = wasm.tinyasr_alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, pointer, bytes.length).set(bytes);
  return pointer;
}

/** Пишет NUL-терминированную строку в память wasm: указатель и длина в байтах для освобождения. */
export function writeCString(wasm: TinyAsrExports, text: string): [pointer: number, length: number] {
  const bytes = new TextEncoder().encode(`${text}\0`);
  return [writeBytes(wasm, bytes), bytes.length];
}

/** Читает NUL-терминированную строку по указателю. */
export function readCString(wasm: TinyAsrExports, pointer: number): string {
  if (!pointer) return "";
  const memory = new Uint8Array(wasm.memory.buffer);
  let end = pointer;
  while (end < memory.length && memory[end] !== 0) {
    end += 1;
  }
  // slice() копирует в обычный буфер: TextDecoder не принимает SharedArrayBuffer.
  return new TextDecoder().decode(memory.slice(pointer, end));
}
