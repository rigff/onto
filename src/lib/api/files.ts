import { call } from "./call";

/** Читает изображение с диска как data URL (файл выбран нативным диалогом). */
export function readImageDataUrl(path: string): Promise<string> {
  return call<string>("read_image_data_url", { path });
}

/** Открывает каталог в системном проводнике (Проводник, Finder). */
export function openInExplorer(path: string): Promise<void> {
  return call<void>("open_in_explorer", { path });
}

/** Есть ли каталог на диске: проверка хоста, работает и в веб-клиенте. */
export function folderExists(path: string): Promise<boolean> {
  return call<boolean>("folder_exists", { path });
}

/** Открывает файл приложением по умолчанию (только окно приложения). */
export function openFile(path: string): Promise<void> {
  return call<void>("open_file", { path });
}

/** Сохраняет текст в файл по пути, выбранному в диалоге сохранения. */
export function saveTextFile(path: string, contents: string): Promise<void> {
  return call<void>("save_text_file", { path, contents });
}

/** Итог копирования файлов в системный буфер обмена. */
export interface CopiedFilesResult {
  /** Сколько существующих файлов легло в буфер. */
  copied: number;
  /** Пути, которых нет на диске: они пропущены. */
  missing: string[];
}

/** Кладет существующие файлы в системный буфер обмена как список файлов
 *  (вставка в Telegram, Проводник, Finder). Только окно приложения. */
export function copyFilesToClipboard(paths: string[]): Promise<CopiedFilesResult> {
  return call<CopiedFilesResult>("copy_files_to_clipboard", { paths });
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
