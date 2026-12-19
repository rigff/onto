import { call } from "./call";

/** Готовность моделей распознавания речи на диске. */
export interface ModelStatus {
  modelsDir: string;
  modelReady: boolean;
  vadReady: boolean;
}

/** Есть ли файлы моделей tinyasr локально. */
export function modelStatus(): Promise<ModelStatus> {
  return call<ModelStatus>("model_status");
}

/** Скачивает отсутствующие модели с Hugging Face. */
export function downloadModels(): Promise<ModelStatus> {
  return call<ModelStatus>("download_models");
}

/** Байты файла модели; Tauri отдает результат как ArrayBuffer. */
export function loadModelBytes(name: string): Promise<ArrayBuffer> {
  return call<ArrayBuffer>("load_model_bytes", { name });
}
