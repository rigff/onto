// Сессия одной диктовки: пушит PCM в воркер распознавания, копит копию
// чанков для tinylid и переигрывает их в новую сессию при смене языка.

import { createLanguageTracker } from "./asr-language";
import { pickStartLanguage, saveVoiceLanguage } from "./voice-models";

/** Стриминговая сессия распознавания одного сообщения. */
export interface RecognizerSession {
  push(pcm: Float32Array): void;
  finish(): void;
}

export interface RecognitionSessionOptions {
  worker: Worker;
  sessionId: number;
  modelLanguages: string[];
}

export function startRecognitionSession(options: RecognitionSessionOptions): RecognizerSession {
  const { worker, sessionId, modelLanguages } = options;
  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  const initialLanguage = pickStartLanguage(modelLanguages);
  let currentLanguage = initialLanguage;
  worker.postMessage({ type: "start", session: sessionId, lang: initialLanguage });

  function handleLanguage(language: string, _probability: number): void {
    saveVoiceLanguage(language);
    if (language === currentLanguage) return;
    currentLanguage = language;
    // Новая сессия слышит всю запись заново: иначе начало фразы осталось бы на прежнем языке.
    worker.postMessage({ type: "replay", session: sessionId, lang: language, chunks: chunks.slice() });
  }

  const tracker = createLanguageTracker(chunks, {
    modelLanguages,
    initialLanguage,
    onLanguage: handleLanguage,
  });

  return {
    push(pcm: Float32Array): void {
      const kept = pcm.slice();
      chunks.push(kept);
      totalSamples += kept.length;
      // Буфер чанка передаем воркеру без копии; view на часть большего
      // буфера сначала копируем, чтобы не отобрать лишнее.
      const chunk = pcm.byteOffset === 0 && pcm.byteLength === pcm.buffer.byteLength ? pcm : pcm.slice();
      worker.postMessage({ type: "push", pcm: chunk }, [chunk.buffer]);
      tracker.notifyAudio(totalSamples);
    },
    finish(): void {
      tracker.stop();
      worker.postMessage({ type: "finish" });
    },
  };
}
