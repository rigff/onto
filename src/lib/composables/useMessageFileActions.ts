import { onBeforeUnmount, ref, type Ref } from "vue";

import { describeError } from "../api/call";
import { copyFilesToClipboard, openFile, openInExplorer } from "../api/files";
import { copyText } from "../modules/code-copy";
import { openFileInEditor } from "../modules/editor-links";
import type { MessageFileEntry } from "../modules/message-files";

export type NoticeSeverity = "ok" | "warn" | "error";

export interface FileNotice {
  text: string;
  severity: NoticeSeverity;
  detail?: string;
}

export interface MessageFileActions {
  copiedKey: Ref<string | null>;
  notice: Ref<FileNotice | null>;
  showNotice: (text: string, severity?: NoticeSeverity, detail?: string) => void;
  copySinglePath: (file: MessageFileEntry) => Promise<void>;
  copySelectedFiles: () => Promise<void>;
  copySelectedPaths: () => Promise<void>;
  revealFolder: (file: MessageFileEntry) => void;
  openOnHost: (file: MessageFileEntry) => void;
  openInEditor: (file: MessageFileEntry) => void;
}

/** Действия блока файлов: копирование путей и файлов, открытие, уведомления. */
export function useMessageFileActions(options: {
  canReveal: boolean;
  selectedPaths: () => string[];
}): MessageFileActions {
  const copiedKey = ref<string | null>(null);
  const notice = ref<FileNotice | null>(null);
  let copiedTimer: number | undefined;
  let noticeTimer: number | undefined;

  function showNotice(text: string, severity: NoticeSeverity = "ok", detail?: string): void {
    notice.value = { text, severity, detail };
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => {
      notice.value = null;
    }, severity === "ok" ? 2600 : 6000);
  }

  /** Ошибки бэкенда на русском показываем как есть, сырые JS-ошибки прячем в подсказку. */
  function humanError(error: unknown, fallback: string): { text: string; detail?: string } {
    const raw = describeError(error).trim();
    if (raw && /[А-Яа-я]/.test(raw)) return { text: raw };
    return { text: fallback, detail: raw || undefined };
  }

  async function copySinglePath(file: MessageFileEntry): Promise<void> {
    if (!(await copyText(file.absolutePath || file.path))) return;
    copiedKey.value = file.key;
    window.clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => {
      copiedKey.value = null;
    }, 1500);
  }

  function formatMissingNames(paths: string[]): string {
    const names = paths.map((path) => path.replace(/\\/g, "/").split("/").pop() || path);
    return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} и еще ${names.length - 3}`;
  }

  async function copySelectedFiles(): Promise<void> {
    const paths = options.selectedPaths();
    if (paths.length === 0) return;
    try {
      if (options.canReveal) {
        const result = await copyFilesToClipboard(paths);
        const copiedLabel = result.copied === 1 ? "Файл скопирован" : `Файлы скопированы: ${result.copied}`;
        if (result.missing.length > 0) {
          showNotice(`${copiedLabel}, не найдены: ${formatMissingNames(result.missing)}`, "warn");
        } else {
          showNotice(copiedLabel);
        }
      } else {
        // В браузере системный список файлов недоступен: копируем пути текстом.
        const copied = await copyText(paths.join("\n"));
        if (!copied) throw new Error("Не удалось скопировать пути");
        showNotice(paths.length === 1 ? "Путь скопирован" : `Пути скопированы: ${paths.length}`);
      }
    } catch (error) {
      const failure = humanError(error, "Не удалось скопировать файлы в буфер обмена");
      showNotice(failure.text, "error", failure.detail);
    }
  }

  async function copySelectedPaths(): Promise<void> {
    const paths = options.selectedPaths();
    if (paths.length === 0) return;
    if (await copyText(paths.join("\n"))) showNotice("Пути скопированы");
  }

  function revealFolder(file: MessageFileEntry): void {
    const absolute = (file.absolutePath || file.path).replace(/\\/g, "/");
    const slash = absolute.lastIndexOf("/");
    const folder = slash > 0 ? absolute.slice(0, slash) : absolute;
    void openInExplorer(folder).catch((error: unknown) => {
      const failure = humanError(error, "Не удалось открыть папку");
      showNotice(failure.text, "error", failure.detail);
    });
  }

  /** Клик по карточке открывает файл в приложении по умолчанию (окно Tauri). */
  function openOnHost(file: MessageFileEntry): void {
    void openFile(file.absolutePath || file.path).catch((error: unknown) => {
      const failure = humanError(error, "Не удалось открыть файл");
      showNotice(failure.text, "error", failure.detail);
    });
  }

  /** Открывает файл в VS Code на строке последнего обращения инструмента. */
  function openInEditor(file: MessageFileEntry): void {
    void openFileInEditor(file.absolutePath || file.path, file.line).catch((error: unknown) => {
      const failure = humanError(error, "Не удалось открыть файл в редакторе");
      showNotice(failure.text, "error", failure.detail);
    });
  }

  onBeforeUnmount(() => {
    window.clearTimeout(copiedTimer);
    window.clearTimeout(noticeTimer);
  });

  return {
    copiedKey,
    notice,
    showNotice,
    copySinglePath,
    copySelectedFiles,
    copySelectedPaths,
    revealFolder,
    openOnHost,
    openInEditor,
  };
}
