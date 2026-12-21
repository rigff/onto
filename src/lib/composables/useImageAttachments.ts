import { ref } from "vue";
import { open } from "@tauri-apps/plugin-dialog";

import { readImageDataUrl } from "../api/files";
import { isTauri } from "../api/transport";
import { randomUuid } from "../modules/uuid";

export interface ImageAttachment {
  id: string;
  dataUrl: string;
}

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp"];

/** Прикрепленные изображения: выбор файлов, вставка из буфера, превью. */
export function useImageAttachments() {
  const attachments = ref<ImageAttachment[]>([]);

  function push(dataUrl: string): void {
    attachments.value.push({ id: randomUuid(), dataUrl });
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
    for (const path of paths) {
      push(await readImageDataUrl(path));
    }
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
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      push(await readAsDataUrl(file));
    }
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
    attachments.value = attachments.value.filter((item) => item.id !== id);
  }

  function clear(): void {
    attachments.value = [];
  }

  return { attachments, addFromDialog, addFiles, addFromClipboard, remove, clear };
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Не удалось прочитать изображение"));
    reader.readAsDataURL(file);
  });
}
