import { call } from "./call";

/** Читает изображение с диска как data URL (файл выбран нативным диалогом). */
export function readImageDataUrl(path: string): Promise<string> {
  return call<string>("read_image_data_url", { path });
}

/** Открывает каталог в системном проводнике (Проводник, Finder). */
export function openInExplorer(path: string): Promise<void> {
  return call<void>("open_in_explorer", { path });
}

/** Каталог в серверном списке выбора рабочей папки (веб-клиент). */
export interface DirectoryEntry {
  name: string;
  path: string;
}

/** Содержимое каталога для диалога выбора папки на стороне сервера. */
export interface DirectoryListing {
  path: string;
  /** Родительский каталог; null - корень диска. */
  parent: string | null;
  directories: DirectoryEntry[];
}

/** Подкаталоги пути; без пути - домашний каталог пользователя. */
export function listDirectories(path?: string): Promise<DirectoryListing> {
  return call<DirectoryListing>("list_directories", { path: path ?? null });
}
