<script setup lang="ts">
import {
  globalAutonomySettings,
  type AutonomyLaunchSettings,
} from "../../lib/modules/autonomy-settings";
import SettingsNumberRow from "../settings/SettingsNumberRow.vue";

/** Дополнительные настройки сессии: ошибки, паузы и тексты продолжения.
 *  idPrefix разделяет id полей, если на странице два экземпляра (диалог и пресет). */
const props = withDefaults(defineProps<{ idPrefix?: string }>(), { idPrefix: "dialog" });
const settings = defineModel<AutonomyLaunchSettings>({ required: true });

function patch(partial: Partial<AutonomyLaunchSettings>): void {
  settings.value = { ...settings.value, ...partial };
}

/** База не может быть больше потолка: второе значение подтягивается. */
function setRetryBase(value: number): void {
  if (value > settings.value.retryMaxSeconds) {
    patch({ retryBaseSeconds: value, retryMaxSeconds: value });
  } else {
    patch({ retryBaseSeconds: value });
  }
}

function setRetryMax(value: number): void {
  if (value < settings.value.retryBaseSeconds) {
    patch({ retryMaxSeconds: value, retryBaseSeconds: value });
  } else {
    patch({ retryMaxSeconds: value });
  }
}

/** Пустой текст возвращает общее значение; поле показывает его же. */
function onTextChange(event: Event, key: "continueText" | "afterCompactText"): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  const typed = event.target.value;
  patch({ [key]: typed.trim().length > 0 ? typed : globalAutonomySettings()[key] });
  event.target.value = settings.value[key];
}
</script>

<template>
  <div class="advanced-fields">
    <SettingsNumberRow
      :id="`${props.idPrefix}-max-failures`"
      title="Ошибок API до паузы"
      :value="settings.maxFailures"
      :min="1"
      :max="50"
      @change="(value) => patch({ maxFailures: value })"
    />
    <SettingsNumberRow
      :id="`${props.idPrefix}-continue-delay`"
      title="Пауза перед продолжением"
      :value="settings.continueDelaySeconds"
      :min="0"
      :max="60"
      :step="0.5"
      unit="с"
      @change="(value) => patch({ continueDelaySeconds: value })"
    />
    <SettingsNumberRow
      :id="`${props.idPrefix}-retry-base`"
      title="Первая пауза после ошибки"
      :value="settings.retryBaseSeconds"
      :min="5"
      :max="600"
      unit="с"
      @change="setRetryBase"
    />
    <SettingsNumberRow
      :id="`${props.idPrefix}-retry-max`"
      title="Потолок паузы после ошибки"
      :value="settings.retryMaxSeconds"
      :min="30"
      :max="3600"
      unit="с"
      @change="setRetryMax"
    />
    <div class="text-field">
      <label class="text-label" :for="`${props.idPrefix}-continue-text`">Текст продолжения</label>
      <textarea
        :id="`${props.idPrefix}-continue-text`"
        class="text-input"
        rows="2"
        :value="settings.continueText"
        @change="onTextChange($event, 'continueText')"
      />
    </div>
    <div class="text-field">
      <label class="text-label" :for="`${props.idPrefix}-after-compact-text`">
        Текст после сжатия контекста
      </label>
      <textarea
        :id="`${props.idPrefix}-after-compact-text`"
        class="text-input"
        rows="2"
        :value="settings.afterCompactText"
        @change="onTextChange($event, 'afterCompactText')"
      />
    </div>
  </div>
</template>

<style scoped>
.advanced-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.text-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.text-label {
  font-size: 12px;
  color: var(--text-dim);
}

.text-input {
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
}

.text-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

@media (max-width: 720px) {
  .text-label {
    font-size: 13px;
  }

  .text-input {
    font-size: 16px;
  }
}
</style>
