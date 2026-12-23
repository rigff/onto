// Определение языка во время диктовки по порогам официального демо tinyasr:
// чем больше речи услышал tinylid, тем ниже требуемая уверенность. Уверенный
// ответ на другом языке модели запускает переключение; подтвержденный язык
// меняется только на заметно более уверенном ответе.

import { detectLanguage } from "./asr-lid";
import type { LanguageProbability } from "./asr-worker-host";
import { matchModelLanguage } from "./voice-models";

const SAMPLE_RATE = 16000;
/** [секунды речи, минимальная вероятность] - пороги демо tinyasr. */
const DETECTION_STEPS: ReadonlyArray<readonly [number, number]> = [
  [1, 0.85],
  [2, 0.75],
  [5, 0.6],
  [10, 0.6],
  [20, 0.6],
];
// Подтвержденный язык меняется только на явно более уверенном ответе, иначе ru и uk качаются туда-сюда.
const CONFIRMED_SWITCH_PROBABILITY = 0.8;
const RETRY_AUDIO_SAMPLES = SAMPLE_RATE / 4;

export interface LanguageTrackerOptions {
  modelLanguages: string[];
  initialLanguage: string;
  onLanguage: (language: string, probability: number) => void;
}

export interface LanguageTracker {
  notifyAudio(totalSamples: number): void;
  stop(): void;
}

export function createLanguageTracker(
  audioChunks: Float32Array[],
  options: LanguageTrackerOptions,
): LanguageTracker {
  let currentLanguage = options.initialLanguage;
  let confirmed = false;
  let disposed = false;
  let busy = false;
  let stepIndex = 0;
  let retryAtSamples = 0;

  function consider(top: LanguageProbability[], minProbability: number): void {
    const best = top[0];
    if (!best || best.lang === "other" || best.p < minProbability) return;
    const matched = matchModelLanguage(options.modelLanguages, best.lang);
    if (!matched) return; // язык не поддерживается выбранной моделью
    if (matched === currentLanguage) {
      confirmed = true;
      options.onLanguage(matched, best.p);
      return;
    }
    if (confirmed && best.p < CONFIRMED_SWITCH_PROBABILITY) return;
    currentLanguage = matched;
    confirmed = true;
    options.onLanguage(matched, best.p);
  }

  async function check(speechSeconds: number, minProbability: number, totalSamples: number): Promise<void> {
    busy = true;
    const detection = await detectLanguage(audioChunks, speechSeconds);
    busy = false;
    if (disposed || !detection) return; // LID недоступен: работаем на стартовом языке
    if (!detection.top) {
      // речи пока меньше, чем нужно для этого шага: повторим после еще 0.25 с аудио
      retryAtSamples = totalSamples + RETRY_AUDIO_SAMPLES;
      return;
    }
    stepIndex += 1;
    consider(detection.top, minProbability);
  }

  function notifyAudio(totalSamples: number): void {
    if (disposed || busy) return;
    const step = DETECTION_STEPS[stepIndex];
    if (!step) return;
    const [speechSeconds, minProbability] = step;
    if (totalSamples < speechSeconds * SAMPLE_RATE || totalSamples < retryAtSamples) return;
    void check(speechSeconds, minProbability, totalSamples);
  }

  function stop(): void {
    disposed = true;
  }

  return { notifyAudio, stop };
}
