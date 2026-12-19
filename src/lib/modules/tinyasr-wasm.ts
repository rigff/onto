// Загрузка tinyasr.wasm. При cross-origin isolation (COOP/COEP) берется
// многопоточная сборка: общая память + воркеры-помощники (их порождает
// страница: вложенные воркеры в Chromium не работают), иначе откат на
// однопоточную relaxed-SIMD сборку. Бинарники - dkaraush/tinyasr (web/).

const VENDOR_DIR = "/vendor";
const MAX_THREADS = 4;
const SPIN_LIMIT = 2000;

/** Экспорты wasm-модуля; указатели и длины представлены числами. */
export interface TinyAsrExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(pointer: number, size: number): void;
  tinyasr_load(
    asrPointer: number,
    asrLength: number,
    vadPointer: number,
    vadLength: number,
    errorPointer: number,
    errorLength: number,
  ): number;
  tinyasr_session_new(
    modelsPointer: number,
    langsPointer: number,
    startLangPointer: number,
    clock: number,
    beam: number,
    lowCpu: number,
  ): number;
  tinyasr_session_push(sessionPointer: number, pcmPointer: number, sampleCount: number): number;
  tinyasr_session_finish(sessionPointer: number): number;
  tinyasr_session_free(sessionPointer: number): void;
  tinyasr_free(modelsPointer: number): void;
  tinyasr_clock(): number;
  tinyasr_chunk_ms(modelsPointer: number): number;
  tinyasr_set_parallel_for(modelsPointer: number, parallelFor: number, user: number, threads: number): void;
  tinyasr_web_parallel_for(): number;
  tinyasr_web_task(task: number, context: number, index: number): void;
}

// Воркер-помощник как в официальном демо: тот же модуль на общей памяти,
// свой стек и TLS; выполняет свою долю каждого parallel-шага.
export const HELPER_SOURCE = `
onmessage = (ev) => {
  const w = ev.data;
  const e = new WebAssembly.Instance(w.mod, {
    env: {
      memory: w.memory,
      now: () => performance.now() / 1000,
      parallel_for: () => { throw new Error("nested parallel step"); },
    },
  }).exports;
  e.__stack_pointer.value = w.top;
  e.__wasm_init_tls(w.tls);
  postMessage("up");
  const ctl = w.ctl;
  const runTask = e[w.name + "_web_task"];
  let seen = 0;
  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen);
    seen = Atomics.load(ctl, 0);
    const n = ctl[1], task = ctl[4], ctx = ctl[5];
    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }
    Atomics.add(ctl, 3, 1); Atomics.notify(ctl, 3);
  }
};
`;

/** Что нужно воркерам-помощникам: модуль, общая память и область управления. */
export interface HelperSpawnRequest {
  mod: WebAssembly.Module;
  memory: WebAssembly.Memory;
  control: Int32Array;
  tops: number[];
  tls: number[];
  spin: number;
}

/** Создание помощников: их порождает страница (из воркера вложенные не создать). */
export type HelperSpawner = (request: HelperSpawnRequest) => Promise<void>;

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

/** Пишет NUL-терминированную строку в память wasm. */
export function writeCString(wasm: TinyAsrExports, text: string): number {
  return writeBytes(wasm, new TextEncoder().encode(`${text}\0`));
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
