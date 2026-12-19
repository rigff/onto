import { call } from "./call";

/** Читает изображение с диска как data URL (файл выбран нативным диалогом). */
export function readImageDataUrl(path: string): Promise<string> {
  return call<string>("read_image_data_url", { path });
}
