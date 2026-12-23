import { computed, onMounted, ref } from "vue";

import { describeError } from "../api/call";
import {
  deleteVoiceModel,
  downloadVoiceModel,
  voiceModelStatus,
  voiceModelsCatalog,
  type VoiceModelEntry,
  type VoiceModelStatus,
} from "../api/voice";
import {
  DEFAULT_VOICE_MODEL,
  buildVoiceModelRows,
  selectVoiceModel,
  selectedVoiceModel,
} from "../modules/voice-models";

/** Панель голосовых моделей: каталог, поиск и действия со скачанными файлами. */
export function useVoiceModels() {
  const catalog = ref<VoiceModelEntry[]>([]);
  const status = ref<VoiceModelStatus | null>(null);
  const query = ref("");
  const loading = ref(true);
  const refreshing = ref(false);
  const downloadingCode = ref<string | null>(null);
  const deletingCode = ref<string | null>(null);
  const errorMessage = ref<string | null>(null);

  const rows = computed(() => buildVoiceModelRows(catalog.value, status.value));
  const filteredRows = computed(() => {
    const needle = query.value.trim().toLowerCase();
    if (!needle) return rows.value;
    return rows.value.filter(
      (row) => row.code.toLowerCase().includes(needle) || row.languages.toLowerCase().includes(needle),
    );
  });
  const vadReady = computed(() => status.value?.vadReady ?? false);
  const lidReady = computed(() => status.value?.lidReady ?? false);
  const modelsDir = computed(() => status.value?.modelsDir ?? "");

  async function loadInitial(): Promise<void> {
    loading.value = true;
    errorMessage.value = null;
    try {
      const [loadedStatus, loadedCatalog] = await Promise.all([
        voiceModelStatus(),
        voiceModelsCatalog(),
      ]);
      status.value = loadedStatus;
      catalog.value = loadedCatalog;
    } catch (error) {
      errorMessage.value = describeError(error);
    } finally {
      loading.value = false;
    }
  }

  async function refresh(): Promise<void> {
    if (refreshing.value) return;
    refreshing.value = true;
    errorMessage.value = null;
    try {
      catalog.value = await voiceModelsCatalog(true);
      status.value = await voiceModelStatus();
    } catch (error) {
      errorMessage.value = describeError(error);
    } finally {
      refreshing.value = false;
    }
  }

  async function download(code: string): Promise<void> {
    if (downloadingCode.value !== null) return;
    downloadingCode.value = code;
    errorMessage.value = null;
    try {
      status.value = await downloadVoiceModel(code);
    } catch (error) {
      errorMessage.value = describeError(error);
    } finally {
      downloadingCode.value = null;
    }
  }

  function select(code: string): void {
    selectVoiceModel(code);
  }

  async function remove(code: string): Promise<void> {
    if (deletingCode.value !== null) return;
    deletingCode.value = code;
    errorMessage.value = null;
    try {
      status.value = await deleteVoiceModel(code);
      // Удалили основную модель: возвращаем выбор к модели по умолчанию,
      // чтобы голосовой ввод не остался без выбранной модели.
      if (code === selectedVoiceModel.value) selectVoiceModel(DEFAULT_VOICE_MODEL);
    } catch (error) {
      errorMessage.value = describeError(error);
    } finally {
      deletingCode.value = null;
    }
  }

  onMounted(() => void loadInitial());

  return {
    query,
    loading,
    refreshing,
    downloadingCode,
    deletingCode,
    errorMessage,
    filteredRows,
    vadReady,
    lidReady,
    modelsDir,
    refresh,
    download,
    select,
    remove,
  };
}
