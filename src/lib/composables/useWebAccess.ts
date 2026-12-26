// Состояние секции "Веб-доступ" в настройках окна: загрузка, черновик
// полей и применение настроек с перезапуском встроенного сервера.

import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";

import { describeError } from "../api/call";
import { isTauri } from "../api/transport";
import {
  regenerateWebToken,
  setWebAccess,
  webAccessInfo,
  type WebAccessInfo,
} from "../api/web";

const PORT_MIN = 1024;
const PORT_MAX = 65535;
const SAVED_HINT_MS = 2500;

export function useWebAccess() {
  const info = ref<WebAccessInfo | null>(null);
  const busy = ref(false);
  const error = ref<string | null>(null);
  const draft = reactive({ enabled: false, port: 4280, https: false });
  /** Сохранение прошло: кнопка на пару секунд показывает "Сохранено". */
  const saved = ref(false);
  let savedTimer: number | undefined;

  /** Есть ли несохраненные изменения относительно примененных настроек. */
  const dirty = computed(() => {
    const current = info.value;
    if (!current) return false;
    return (
      draft.enabled !== current.enabled ||
      draft.https !== current.https ||
      Math.trunc(Number(draft.port)) !== current.port
    );
  });

  function clearSaved(): void {
    saved.value = false;
    window.clearTimeout(savedTimer);
    savedTimer = undefined;
  }

  function applyInfo(next: WebAccessInfo): void {
    info.value = next;
    draft.enabled = next.enabled;
    draft.port = next.port;
    draft.https = next.https;
  }

  async function load(): Promise<void> {
    try {
      applyInfo(await webAccessInfo());
    } catch (err) {
      error.value = describeError(err);
    }
  }

  async function save(): Promise<void> {
    if (busy.value || !dirty.value) return;
    const port = Math.trunc(Number(draft.port));
    if (!Number.isFinite(port) || port < PORT_MIN || port > PORT_MAX) {
      error.value = `Порт должен быть от ${PORT_MIN} до ${PORT_MAX}`;
      return;
    }
    busy.value = true;
    error.value = null;
    clearSaved();
    try {
      applyInfo(await setWebAccess(draft.enabled, port, draft.https));
      saved.value = true;
      savedTimer = window.setTimeout(() => {
        saved.value = false;
      }, SAVED_HINT_MS);
    } catch (err) {
      error.value = describeError(err);
    } finally {
      busy.value = false;
    }
  }

  async function regenerate(): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      applyInfo(await regenerateWebToken());
    } catch (err) {
      error.value = describeError(err);
    } finally {
      busy.value = false;
    }
  }

  // Правка полей после сохранения снимает подпись "Сохранено".
  watch(dirty, (isDirty) => {
    if (isDirty) clearSaved();
  });

  // В браузере настройки сервера не запрашиваются: команд веб-доступа в
  // веб-API нет, ими управляет только окно на основной машине.
  onMounted(() => {
    if (isTauri()) void load();
  });

  onBeforeUnmount(clearSaved);

  return { info, busy, error, draft, dirty, saved, save, regenerate };
}
