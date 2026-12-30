import { ref, watch, type WatchStopHandle } from "vue";

import { describeError } from "../api/call";
import { isTauri } from "../api/transport";
import { ensureAsrReady, startRecognition, type RecognizerSession } from "../modules/asr";

const CHUNK_SAMPLES = 640; // 40 мс при 16 кГц - длина чанка tinyasr

/** Захват микрофона и AudioWorklet работают только в защищенном контексте
 *  (HTTPS или localhost); окно Tauri всегда считается доверенным. */
export const voiceCaptureAvailable =
  isTauri() ||
  (typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === "function");
const INSECURE_VOICE_ERROR = "Голосовой ввод доступен только по HTTPS (или на localhost)";
// Ошибка голосового ввода не должна залипать в поле ввода навсегда.
const ERROR_VISIBLE_MS = 5000;

/**
 * Ворклет ресемплинга микрофона в 16 кГц моно. Грузится из Blob, потому что
 * Vite не подставляет URL файла в строковый аргумент addModule.
 * Результат копится в чанк tinyasr прямо здесь: один postMessage на 40 мс
 * вместо сообщения на каждый блок рендера (128 семплов, ~375 в секунду).
 */
const RESAMPLE_PROCESSOR_SOURCE = `
const CHUNK_SAMPLES = ${CHUNK_SAMPLES};
class ResampleTo16kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.leftover = new Float32Array(0);
    this.chunk = new Float32Array(CHUNK_SAMPLES);
    this.filled = 0;
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    const combined = new Float32Array(this.leftover.length + input.length);
    combined.set(this.leftover, 0);
    combined.set(input, this.leftover.length);
    const outLength = Math.max(0, Math.floor((combined.length - 1) / this.ratio));
    for (let i = 0; i < outLength; i++) {
      const t = i * this.ratio;
      const base = Math.floor(t);
      const frac = t - base;
      let sample;
      if (frac < 1e-6) {
        // При кратных соотношениях (48k -> 16k) усредняем тройки семплов,
        // как делает сам Telegram перед tinyasr.
        const start = Math.max(0, base - 1);
        const end = Math.min(combined.length - 1, base + 1);
        let sum = 0;
        for (let j = start; j <= end; j++) sum += combined[j];
        sample = sum / (end - start + 1);
      } else {
        const next = Math.min(base + 1, combined.length - 1);
        sample = combined[base] * (1 - frac) + combined[next] * frac;
      }
      this.chunk[this.filled++] = sample;
      if (this.filled === CHUNK_SAMPLES) {
        const out = this.chunk;
        this.port.postMessage(out, [out.buffer]);
        this.chunk = new Float32Array(CHUNK_SAMPLES);
        this.filled = 0;
      }
    }
    const consumed = Math.floor(outLength * this.ratio);
    this.leftover = combined.slice(consumed);
    return true;
  }
}
registerProcessor("resample-to-16k", ResampleTo16kProcessor);
`;

/** Состояние записи голоса: запись, подготовка модели, живой транскрипт. */
export function useVoiceInput() {
  const recording = ref(false);
  const preparing = ref(false);
  const transcript = ref("");
  const errorMessage = ref<string | null>(null);
  /** Громкость голоса 0..1 для визуализации кнопки записи. Обычный объект,
   *  а не ref: обновление на каждом кадре не должно перерисовывать композер. */
  const level = { current: 0 };

  let mediaStream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let levelData: Uint8Array<ArrayBuffer> | null = null;
  let levelRaf = 0;
  let recognizer: RecognizerSession | null = null;
  let chunkBuffer = new Float32Array(0);
  let transcriptWatcher: WatchStopHandle | null = null;
  let stopCallback: ((text: string) => void) | null = null;
  // В поле ввода транскрипт применяется не чаще ~10 раз в секунду: частичные
  // слова не дребезжат, хотя распознавание по-прежнему идет чанками по 40 мс.
  let transcriptTimer: number | undefined;
  let latestTranscript = "";
  let errorTimer: number | undefined;
  const TRANSCRIPT_UI_INTERVAL_MS = 90;
  /** Номер запуска подготовки: stop во время подготовки отменяет его, и
   *  запись не включится уже после отпущенной клавиши. */
  let startToken = 0;

  function showError(message: string): void {
    errorMessage.value = message;
    if (errorTimer !== undefined) window.clearTimeout(errorTimer);
    errorTimer = window.setTimeout(() => {
      errorTimer = undefined;
      errorMessage.value = null;
    }, ERROR_VISIBLE_MS);
  }

  function clearError(): void {
    if (errorTimer !== undefined) {
      window.clearTimeout(errorTimer);
      errorTimer = undefined;
    }
    errorMessage.value = null;
  }

  function clearTranscriptTimer(): void {
    if (transcriptTimer === undefined) return;
    window.clearTimeout(transcriptTimer);
    transcriptTimer = undefined;
  }

  function flushPendingTranscript(): void {
    if (transcriptTimer === undefined) return;
    clearTranscriptTimer();
    transcript.value = latestTranscript.trim();
  }

  async function start(onDone: (text: string) => void): Promise<void> {
    if (recording.value || preparing.value) return;
    clearError();
    if (!voiceCaptureAvailable) {
      showError(INSECURE_VOICE_ERROR);
      return;
    }
    // Прошлый транскрипт не должен мелькать или вернуться в поле ввода.
    clearTranscriptTimer();
    latestTranscript = "";
    transcript.value = "";
    const token = ++startToken;
    const cancelled = (): boolean => token !== startToken;
    preparing.value = true;
    try {
      await ensureAsrReady();
      if (cancelled()) return;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      // Поток и контекст запоминаем сразу: cleanup в catch должен уметь
      // остановить их, даже если подготовка распознавания сорвется.
      mediaStream = stream;
      if (cancelled()) return;
      const context = new AudioContext();
      audioContext = context;
      const blobUrl = URL.createObjectURL(
        new Blob([RESAMPLE_PROCESSOR_SOURCE], { type: "text/javascript" }),
      );
      await context.audioWorklet.addModule(blobUrl);
      URL.revokeObjectURL(blobUrl);
      if (cancelled()) return;
      const source = context.createMediaStreamSource(stream);
      const resampler = new AudioWorkletNode(context, "resample-to-16k");
      resampler.port.onmessage = (event: MessageEvent<Float32Array>) => pushPcm(event.data);
      source.connect(resampler);
      // Анализатор громкости: отдельная ветка графа, распознавание не трогает.
      analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      levelData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      source.connect(analyser);

      const recognition = await startRecognition();
      if (cancelled()) return;
      recognizer = recognition.session;
      stopCallback = onDone;
      // Живой транскрипт - склейка финального текста и частичного хвоста.
      transcriptWatcher = watch(
        recognition.transcript.full,
        (value) => {
          latestTranscript = value;
          if (transcriptTimer !== undefined) return;
          transcript.value = value.trim();
          transcriptTimer = window.setTimeout(() => {
            transcriptTimer = undefined;
            transcript.value = latestTranscript.trim();
          }, TRANSCRIPT_UI_INTERVAL_MS);
        },
        { flush: "sync" },
      );
      recording.value = true;
      preparing.value = false;
      startLevelLoop();
    } catch (error) {
      preparing.value = false;
      showError(describeError(error));
      cleanup();
    } finally {
      if (cancelled()) {
        // Отменили во время подготовки: гасим поток и контекст, записи не будет.
        preparing.value = false;
        cleanup();
      }
    }
  }

  /** RMS громкости с плавной огибающей: подъем быстрее спада, но без рывков. */
  function startLevelLoop(): void {
    cancelAnimationFrame(levelRaf);
    let lastTime = 0;
    const step = (now: number): void => {
      if (!analyser || !levelData) return;
      const dt = lastTime === 0 ? 0.016 : Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      analyser.getByteTimeDomainData(levelData);
      let sum = 0;
      for (let index = 0; index < levelData.length; index++) {
        const value = ((levelData[index] ?? 128) - 128) / 128;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / levelData.length);
      // Микрофоны бывают тихими: отсекаем шумовой порог и растягиваем
      // остаток на весь диапазон, чтобы визуализатор живо реагировал.
      const target = Math.min(1, Math.max(0, (rms - 0.005) * 16));
      // Сглаживание по времени: атака ~0.1с, спад ~0.3с.
      const smoothing = Math.min(1, dt * (target > level.current ? 10 : 3.2));
      level.current += (target - level.current) * smoothing;
      levelRaf = requestAnimationFrame(step);
    };
    levelRaf = requestAnimationFrame(step);
  }

  async function stop(): Promise<void> {
    // Отмена во время подготовки модели: запись еще не началась, но
    // отпущенная клавиша push-to-talk не должна включать ее задним числом.
    if (preparing.value) {
      startToken += 1;
      preparing.value = false;
      cleanup();
      return;
    }
    if (!recording.value) return;
    recording.value = false;
    transcriptWatcher?.();
    transcriptWatcher = null;
    recognizer?.finish();
    recognizer = null;
    // Забираем последнее (возможно, отложенное троттлингом) обновление текста.
    flushPendingTranscript();
    const finalText = transcript.value.trim();
    const onDone = stopCallback;
    cleanup();
    if (finalText) {
      onDone?.(finalText);
    }
  }

  function pushPcm(pcm: Float32Array): void {
    const combined = new Float32Array(chunkBuffer.length + pcm.length);
    combined.set(chunkBuffer, 0);
    combined.set(pcm, chunkBuffer.length);
    let consumed = 0;
    while (combined.length - consumed >= CHUNK_SAMPLES) {
      recognizer?.push(combined.slice(consumed, consumed + CHUNK_SAMPLES));
      consumed += CHUNK_SAMPLES;
    }
    chunkBuffer = combined.slice(consumed);
  }

  function cleanup(): void {
    cancelAnimationFrame(levelRaf);
    clearTranscriptTimer();
    latestTranscript = "";
    transcriptWatcher?.();
    transcriptWatcher = null;
    level.current = 0;
    analyser = null;
    levelData = null;
    mediaStream?.getTracks().forEach((track) => track.stop());
    mediaStream = null;
    void audioContext?.close();
    audioContext = null;
    chunkBuffer = new Float32Array(0);
    stopCallback = null;
  }

  return { recording, preparing, transcript, errorMessage, level, start, stop };
}
