import { call } from "./call";
import { fetchModelBytes } from "./transport";

/** Готовность голосовых моделей на диске. */
export interface VoiceModelStatus {
  modelsDir: string;
  vadReady: boolean;
  /** Модель определения языка tinylid.bin на диске. */
  lidReady: boolean;
  /** Коды скачанных моделей (файлы <код>.tzf). */
  installed: string[];
}

/** Модель tinyasr из каталога Hugging Face. */
export interface VoiceModelEntry {
  code: string;
  /** Размер архива для скачивания в байтах. */
  sizeBytes: number;
}

/** Какие голосовые модели и Silero VAD уже лежат на диске. */
export function voiceModelStatus(): Promise<VoiceModelStatus> {
  return call<VoiceModelStatus>("voice_model_status");
}

/** Каталог tinyasr; refresh - перечитать список с Hugging Face. */
export function voiceModelsCatalog(refresh = false): Promise<VoiceModelEntry[]> {
  return call<VoiceModelEntry[]>("voice_models_catalog", { refresh });
}

/** Скачивает модель и Silero VAD, если их еще нет; возвращает новое состояние. */
export function downloadVoiceModel(code: string): Promise<VoiceModelStatus> {
  return call<VoiceModelStatus>("download_voice_model", { code });
}

/** Удаляет скачанный файл модели; возвращает новое состояние. */
export function deleteVoiceModel(code: string): Promise<VoiceModelStatus> {
  return call<VoiceModelStatus>("delete_voice_model", { code });
}

/** Байты файла модели или VAD: в окне через IPC, в браузере - HTTP-потоком. */
export function loadModelBytes(name: string): Promise<ArrayBuffer> {
  return fetchModelBytes(name);
}
