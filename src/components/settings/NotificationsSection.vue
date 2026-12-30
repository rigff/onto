<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import {
  getPushConfig,
  testPush,
  updatePushConfig,
  type PushConfig,
} from "../../lib/api/push";
import { formatCheckpointTime } from "../../lib/modules/checkpoint-format";
import SettingsToggleRow from "./SettingsToggleRow.vue";

/** Настройки пушей на телефон (B4): ntfy-адрес, тема и какие события шлить. */
const config = ref<PushConfig | null>(null);
const loading = ref(true);
const saving = ref(false);
const testing = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

const statusText = computed(() => {
  if (notice.value) return notice.value;
  const current = config.value;
  if (!current) return "";
  if (current.lastError) return `Последняя отправка не удалась: ${current.lastError}`;
  if (current.lastSentAt) return `Последний пуш отправлен в ${formatCheckpointTime(current.lastSentAt)}`;
  return "";
});
const statusIsError = computed(() => !notice.value && Boolean(config.value?.lastError));

onMounted(async () => {
  try {
    config.value = await getPushConfig();
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    loading.value = false;
  }
});

async function save(patch: Partial<PushConfig>): Promise<void> {
  if (!config.value || saving.value) return;
  const previous = config.value;
  config.value = { ...previous, ...patch };
  saving.value = true;
  error.value = null;
  notice.value = null;
  try {
    config.value = await updatePushConfig(config.value);
  } catch (caught) {
    config.value = previous;
    error.value = describeError(caught);
  } finally {
    saving.value = false;
  }
}

function onUrlChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  void save({ url: event.target.value });
}

function onTopicChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  void save({ topic: event.target.value });
}

async function sendTest(): Promise<void> {
  if (testing.value || !config.value) return;
  testing.value = true;
  error.value = null;
  notice.value = null;
  try {
    await testPush();
    notice.value = "Тестовый пуш отправлен: проверьте телефон";
    config.value = await getPushConfig();
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <section class="notifications-section">
    <h2 class="section-title">Уведомления</h2>
    <p class="section-hint">
      Пуши на телефон через ntfy: приложение ntfy подписывается на тему, а Onto присылает туда
      вопросы, паузы автопилота и упавшие фоновые задачи. При включенном веб-доступе запрос
      разрешения приходит с кнопками «Разрешить» и «Отклонить», а нажатие на пуш открывает
      приложение на телефоне. По умолчанию выключено.
    </p>
    <p v-if="loading" class="state" role="status">Загружаю настройки…</p>
    <template v-else-if="config">
      <SettingsToggleRow
        title="Пуши на телефон"
        hint="События уходят на настроенный адрес ntfy; без адреса и темы ничего не отправляется"
        :checked="config.enabled"
        @change="(value) => save({ enabled: value })"
      />
      <label class="field">
        <span class="field-label">Адрес ntfy</span>
        <input
          class="field-input"
          type="url"
          spellcheck="false"
          placeholder="https://ntfy.sh или свой сервер"
          :value="config.url"
          @change="onUrlChange"
        />
        <span class="field-hint">
          Только адрес сервера, без темы: https://ntfy.sh или свой сервер с http:// или https://
        </span>
      </label>
      <label class="field">
        <span class="field-label">Тема (topic)</span>
        <input
          class="field-input"
          spellcheck="false"
          placeholder="например, onto-home"
          :value="config.topic"
          @change="onTopicChange"
        />
        <span class="field-hint">
          Подпишитесь на эту тему в приложении ntfy: латинские буквы, цифры, - и _. Публичный
          ntfy.sh видит любой, кто знает тему: выбирайте длинную случайную тему или свой сервер.
        </span>
      </label>
      <SettingsToggleRow
        title="Вопросы и разрешения"
        hint="Агент просит разрешение или задает вопрос"
        :checked="config.onAttention"
        @change="(value) => save({ onAttention: value })"
      />
      <SettingsToggleRow
        title="Автопилот"
        hint="Смена встала на паузу или завершилась"
        :checked="config.onAutopilot"
        @change="(value) => save({ onAutopilot: value })"
      />
      <SettingsToggleRow
        title="Упавшие фоновые задачи"
        hint="Фоновая команда завершилась с ошибкой"
        :checked="config.onBackgroundFailed"
        @change="(value) => save({ onBackgroundFailed: value })"
      />
      <p v-if="config.enabled && (!config.url.trim() || !config.topic.trim())" class="warning" role="status">
        Пуши включены, но адрес или тема пустые: отправлять некуда.
      </p>
      <div class="actions">
        <button
          class="test-button"
          type="button"
          :disabled="testing || saving || !config.url.trim() || !config.topic.trim()"
          @click="sendTest"
        >
          {{ testing ? "Отправляю…" : "Отправить тестовый пуш" }}
        </button>
        <span v-if="statusText" class="status" :class="{ error: statusIsError }" role="status">
          {{ statusText }}
        </span>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </template>
    <p v-else-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.notifications-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title {
  margin: 0;
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
}

.section-hint {
  margin: -6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.state {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-label {
  color: var(--text);
  font-size: 13px;
}

.field-input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
}

.field-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.field-hint {
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.warning {
  margin: 0;
  color: var(--warning);
  font-size: 12px;
}

.actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.test-button {
  min-height: 32px;
  padding: 6px 12px;
  border: 1px solid var(--accent-fill);
  border-radius: 7px;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: 13px;
}

.test-button:hover:not(:disabled) {
  filter: brightness(1.08);
}

.test-button:disabled {
  opacity: 0.55;
}

.status {
  color: var(--green);
  font-size: 12px;
}

.status.error,
.error {
  color: var(--danger);
}

.error {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
}

@media (max-width: 720px) {
  .field-input {
    font-size: 16px;
  }

  .test-button {
    min-height: 42px;
    padding: 8px 14px;
  }
}
</style>
