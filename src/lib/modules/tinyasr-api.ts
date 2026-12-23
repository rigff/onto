// Экспорты wasm-движка tinyasr v10 (распознавание речи и tinylid) и исходник
// воркера-помощника. Вынесено из загрузчика, чтобы воркеры распознавания и
// определения языка делили одно описание API.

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
  tinyasr_lang_count(modelsPointer: number): number;
  tinyasr_lang(modelsPointer: number, index: number): number;
  /** Ровно один язык; ошибка (пустой список, чужой язык) пишется в err-буфер. */
  tinyasr_session_new(
    modelsPointer: number,
    langPointer: number,
    clock: number,
    beam: number,
    lowCpu: number,
    errorPointer: number,
    errorLength: number,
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
  tinylid_alloc(length: number): number;
  tinylid_dealloc(pointer: number, length: number): void;
  tinylid_load(modelPointer: number, modelLength: number): number;
  tinylid_free(modelPointer: number): void;
  tinylid_num_languages(modelPointer: number): number;
  tinylid_language(modelPointer: number, index: number): number;
  tinylid_predict(
    modelPointer: number,
    audioPointer: number,
    sampleCount: number,
    sampleRate: number,
    exact: number,
    probsPointer: number,
  ): number;
  tinylid_predict_parallel(
    modelPointer: number,
    audioPointer: number,
    sampleCount: number,
    sampleRate: number,
    exact: number,
    probsPointer: number,
  ): number;
  tinylid_set_parallel_for(modelPointer: number, parallelFor: number, user: number, threads: number): void;
}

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
