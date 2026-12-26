<script setup lang="ts">
import { computed, ref } from "vue";

import type { WebAccessInfo } from "../../lib/api/web";
import { copyText } from "../../lib/modules/code-copy";

const props = defineProps<{ info: WebAccessInfo; busy: boolean }>();
const emit = defineEmits<{ regenerate: [] }>();

/** Перевыпуск кода выкидывает все подключенные устройства: просим
 *  подтверждение в два шага, как при удалении сессии. */
const confirmingRegenerate = ref(false);

function confirmRegenerate(): void {
  confirmingRegenerate.value = false;
  emit("regenerate");
}

const HTTPS_NOTE =
  "Сертификат самоподписанный: при первом входе браузер покажет предупреждение, его нужно принять один раз.";
const HTTP_NOTE =
  "Голосовой ввод с телефона работает только по HTTPS: включите его выше или откройте Onto через Tailscale.";

/** Ссылка с кодом доступа для QR и копирования. */
const link = computed(() =>
  props.info.urls[0] ? `${props.info.urls[0]}#token=${props.info.token}` : null,
);

const copied = ref<"token" | "link" | null>(null);

async function copy(kind: "token" | "link", text: string): Promise<void> {
  if (!(await copyText(text))) return;
  copied.value = kind;
  window.setTimeout(() => {
    if (copied.value === kind) copied.value = null;
  }, 1500);
}
</script>

<template>
  <div class="connection">
    <div v-if="info.qrSvg" class="qr" aria-label="QR-код для входа" v-html="info.qrSvg" />
    <div class="details">
      <p class="note">{{ info.https ? HTTPS_NOTE : HTTP_NOTE }}</p>
      <ul v-if="info.urls.length > 0" class="urls">
        <li v-for="url in info.urls" :key="url" class="url">{{ url }}</li>
      </ul>
      <p v-else class="note">Сетевые адреса не найдены.</p>
      <div class="secret-row">
        <span class="secret-label">Код доступа</span>
        <code class="secret">{{ info.token }}</code>
        <button class="copy" @click="copy('token', info.token)">
          {{ copied === "token" ? "Скопировано" : "Копировать" }}
        </button>
      </div>
      <div v-if="link" class="secret-row">
        <span class="secret-label">Ссылка входа</span>
        <code class="secret link-text">{{ link }}</code>
        <button class="copy" @click="copy('link', link)">
          {{ copied === "link" ? "Скопировано" : "Копировать" }}
        </button>
      </div>
      <button
        v-if="!confirmingRegenerate"
        class="regenerate"
        :disabled="busy"
        @click="confirmingRegenerate = true"
      >
        Выпустить новый код доступа
      </button>
      <div
        v-else
        class="regenerate-confirm"
        role="alertdialog"
        aria-label="Выпустить новый код доступа"
      >
        <p class="confirm-note">Подключенные устройства потеряют доступ и попадут на экран входа.</p>
        <div class="confirm-actions">
          <button class="confirm-cancel" :disabled="busy" @click="confirmingRegenerate = false">
            Отмена
          </button>
          <button class="confirm-apply" :disabled="busy" @click="confirmRegenerate">Выпустить</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.connection {
  display: flex;
  gap: 16px;
  margin-top: 12px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.qr {
  flex-shrink: 0;
  width: 190px;
  height: 190px;
  padding: 6px;
  border-radius: 10px;
  background: #ffffff;
}

.qr :deep(svg) {
  display: block;
  width: 100%;
  height: 100%;
}

.details {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.note {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-dim);
}

.urls {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.url {
  font-family: var(--mono);
  font-size: 13px;
  color: var(--text);
}

.secret-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.secret-label {
  flex-shrink: 0;
  width: 96px;
  font-size: 12px;
  color: var(--text-dim);
}

.secret {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--text);
}

.copy,
.regenerate {
  flex-shrink: 0;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface-high);
  color: var(--text);
  font-size: 12px;
}

.copy:hover,
.regenerate:hover {
  border-color: var(--border-strong);
}

.regenerate {
  align-self: flex-start;
  border-color: var(--accent-border);
  color: var(--accent);
  background: transparent;
}

.regenerate:disabled {
  opacity: 0.5;
}

.regenerate-confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-high);
}

.confirm-note {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.confirm-cancel,
.confirm-apply {
  padding: 5px 10px;
  border-radius: 7px;
  font-size: 12px;
}

.confirm-cancel {
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-dim);
}

.confirm-cancel:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.confirm-apply {
  border: 1px solid var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
}

@media (max-width: 720px) {
  .connection {
    flex-direction: column;
    align-items: stretch;
    padding: 14px 12px;
  }

  .qr {
    align-self: center;
    width: 220px;
    height: 220px;
  }

  /* В колонке подробности растягиваются на всю ширину: иначе длинная
     ссылка или код доступа раздувают блок и уводят кнопки за экран. */
  .details {
    width: 100%;
  }

  .url {
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  .secret-label {
    width: 84px;
    font-size: 13px;
  }

  .secret {
    font-size: 13px;
  }

  .copy,
  .regenerate {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .confirm-note {
    font-size: 13px;
  }

  .confirm-cancel,
  .confirm-apply {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }
}
</style>
