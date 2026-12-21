// Серверный просмотр каталогов для выбора рабочей папки в браузере:
// у веб-клиента нет доступа к путям основной машины, список отдает бэкенд.

import { ref } from "vue";

import { describeError } from "../api/call";
import { listDirectories, type DirectoryListing } from "../api/files";

export function useDirectoryBrowser() {
  const listing = ref<DirectoryListing | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);

  /** Загружает каталог; без пути - домашний каталог пользователя. */
  async function open(path?: string): Promise<void> {
    if (loading.value) return;
    loading.value = true;
    error.value = null;
    try {
      listing.value = await listDirectories(path);
    } catch (err) {
      error.value = describeError(err);
    } finally {
      loading.value = false;
    }
  }

  /** Возврат в домашний каталог: удобно после ошибки в ручном пути. */
  function openHome(): Promise<void> {
    return open();
  }

  /** Подъем на уровень вверх; в корне диска родителя нет. */
  function up(): void {
    const parent = listing.value?.parent;
    if (parent) void open(parent);
  }

  return { listing, loading, error, open, openHome, up };
}
