import { computed, reactive } from "vue";
import { open } from "@tauri-apps/plugin-dialog";

import { readImageDataUrl } from "../api/files";
import { isTauri } from "../api/transport";
import { randomUuid } from "../modules/uuid";

export interface ImageAttachment {
  id: string;
  dataUrl: string;
}

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp"];

// Вложения живут по вкладке, как и черновики: переключение вкладок не должно
// переносить картинку из одной сессии в другую.
const attachmentsByTab = reactive<Record<string, ImageAttachment[]>>({});
// Ошибка прикрепления тоже по вкладке и гаснет сама, как подсказки голоса.
const attachmentErrorsByTab = reactive<Record<string, string | null>>({});
const attachmentErrorTimers = new Map<string, number>();
const ATTACHMENT_ERROR_VISIBLE_MS = 5000;

function clearAttachmentError(tabId: string): void {
  const timer = attachmentErrorTimers.get(tabId);
  if (timer !== undefined) window.clearTimeout(timer);
  attachmentErrorTimers.delete(tabId);
  attachmentErrorsByTab[tabId] = null;
}

function reportAttachmentFailures(tabId: string, failed: number): void {
  if (failed <= 0) return;
  attachmentErrorsByTab[tabId] =
    failed === 1
      ? "Не удалось прикрепить изображение"
      : `Не удалось прикрепить изображений: ${failed}`;
  const previous = attachmentErrorTimers.get(tabId);
  if (previous !== undefined) window.clearTimeout(previous);
  attachmentErrorTimers.set(
    tabId,
    window.setTimeout(() => {
      attachmentErrorsByTab[tabId] = null;
      attachmentErrorTimers.delete(tabId);
    }, ATTACHMENT_ERROR_VISIBLE_MS),
  );
}

/** Закрытая вкладка освобождает свои вложения. */
export function removeImageAttachments(tabId: string): void {
  delete attachmentsByTab[tabId];
  clearAttachmentError(tabId);
  delete attachmentErrorsByTab[tabId];
}

/** Прикрепленные изображения: выбор файлов, вставка из буфера, превью. */
export function useImageAttachments(tabId: () => string) {
  const attachments = computed<ImageAttachment[]>(() => attachmentsByTab[tabId()] ?? []);
  const attachmentError = computed<string | null>(() => attachmentErrorsByTab[tabId()] ?? null);

  function push(dataUrl: string): void {
    const id = tabId();
    (attachmentsByTab[id] ??= []).push({ id: randomUuid(), dataUrl });
  }

  /** Нативный диалог выбора файлов в окне Tauri; в браузере - input file
   *  (на телефоне он же предлагает камеру и галерею). */
  async function addFromDialog(): Promise<void> {
    if (!isTauri()) {
      pickFilesInBrowser();
      return;
    }
    const selected = await open({
      multiple: true,
      filters: [{ name: "Изображения", extensions: IMAGE_EXTENSIONS }],
    });
    const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
    clearAttachmentError(tabId());
    let failed = 0;
    // Один нечитаемый файл не должен отменять остальные и терять причину.
    for (const path of paths) {
      try {
        push(await readImageDataUrl(path));
      } catch {
        failed += 1;
      }
    }
    reportAttachmentFailures(tabId(), failed);
  }

  /** Скрытый input type=file: change приходит асинхронно, элемент убираем сами,
   *  а при отмене диалога (change не придет) - по возврату фокуса в окно. */
  function pickFilesInBrowser(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.style.display = "none";
    const cleanup = (): void => input.remove();
    input.addEventListener(
      "change",
      () => {
        const files = Array.from(input.files ?? []);
        cleanup();
        if (files.length > 0) void addFiles(files);
      },
      { once: true },
    );
    window.addEventListener("focus", () => window.setTimeout(cleanup, 1000), { once: true });
    document.body.appendChild(input);
    input.click();
  }

  async function addFiles(files: File[]): Promise<void> {
    clearAttachmentError(tabId());
    let failed = 0;
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      try {
        push(await readAsDataUrl(file));
      } catch {
        failed += 1;
      }
    }
    reportAttachmentFailures(tabId(), failed);
  }

  async function addFromClipboard(event: ClipboardEvent): Promise<void> {
    const data = event.clipboardData;
    if (!data) return;
    // Скриншоты из буфера приходят через items; files - запасной путь.
    const files: File[] = [];
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (files.length === 0) {
      for (const file of Array.from(data.files ?? [])) {
        if (file.type.startsWith("image/")) files.push(file);
      }
    }
    if (files.length === 0) return;
    event.preventDefault();
    await addFiles(files);
  }

  function remove(id: string): void {
    const list = attachmentsByTab[tabId()];
    if (list) attachmentsByTab[tabId()] = list.filter((item) => item.id !== id);
  }

  function clear(): void {
    delete attachmentsByTab[tabId()];
    clearAttachmentError(tabId());
  }

  return { attachments, attachmentError, addFromDialog, addFiles, addFromClipboard, remove, clear };
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Не удалось прочитать изображение"));
    reader.readAsDataURL(file);
  });
}
