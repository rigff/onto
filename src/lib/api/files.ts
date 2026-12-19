import { call } from "./call";

/** Читает изображение с диска как data URL (файл выбран нативным диалогом). */
export function readImageDataUrl(path: string): Promise<string> {
  return call<string>("read_image_data_url", { path });
}

/** Открывает каталог в системном проводнике (Проводник, Finder). */
export function openInExplorer(path: string): Promise<void> {
  return call<void>("open_in_explorer", { path });
}
