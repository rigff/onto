// Состояние секции "Веб-доступ" в настройках окна: загрузка, черновик
// полей и применение настроек с перезапуском встроенного сервера.

import { onMounted, reactive, ref } from "vue";

import { describeError } from "../api/call";
import { isTauri } from "../api/transport";
import {
  regenerateWebToken,
  setWebAccess,
  webAccessInfo,
  type WebAccessInfo,
} from "../api/web";

export function useWebAccess() {
  const info = ref<WebAccessInfo | null>(null);
  const busy = ref(false);
  const error = ref<string | null>(null);
  const draft = reactive({ enabled: false, port: 4280, https: false });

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
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      applyInfo(await setWebAccess(draft.enabled, Math.trunc(Number(draft.port)), draft.https));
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

  // В браузере настройки сервера не запрашиваются: команд веб-доступа в
  // веб-API нет, ими управляет только окно на основной машине.
  onMounted(() => {
    if (isTauri()) void load();
  });

  return { info, busy, error, draft, save, regenerate };
}
