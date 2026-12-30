<script setup lang="ts">
import { ref, watch } from "vue";

/** Строка настройки с числовым полем: значение проверяется и ограничивается
 *  диапазоном при вводе с клавиатуры (Enter или уход из поля). */
const props = defineProps<{
  id: string;
  title: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}>();

const emit = defineEmits<{ change: [value: number] }>();

const draft = ref<string | number>(props.value);
watch(
  () => props.value,
  (value) => {
    draft.value = value;
  },
);

function commit(): void {
  // v-model у input type=number может положить в draft число, а не строку.
  const parsed = Number(String(draft.value).replace(",", "."));
  const clamped = Number.isFinite(parsed)
    ? Math.min(props.max, Math.max(props.min, parsed))
    : props.value;
  draft.value = clamped;
  if (clamped !== props.value) emit("change", clamped);
}
</script>

<template>
  <label class="number-row" :for="id">
    <span class="number-info">
      <span class="number-title">{{ title }}</span>
      <span v-if="hint" class="number-hint">{{ hint }}</span>
    </span>
    <span class="number-field">
      <input
        :id="id"
        v-model="draft"
        class="number-input"
        type="number"
        inputmode="decimal"
        :min="min"
        :max="max"
        :step="step ?? 1"
        @change="commit"
        @blur="commit"
      />
      <span v-if="unit" class="number-unit">{{ unit }}</span>
    </span>
  </label>
</template>

<style scoped>
.number-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  cursor: text;
}

.number-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.number-title {
  font-size: 13px;
  color: var(--text);
}

.number-hint {
  font-size: 11px;
  color: var(--text-dim);
  line-height: 1.35;
}

.number-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.number-input {
  width: 72px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--chat-bg, transparent);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.number-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.number-unit {
  min-width: 20px;
  font-size: 12px;
  color: var(--text-faint);
}

@media (max-width: 720px) {
  .number-title {
    font-size: 14px;
  }

  .number-hint {
    font-size: 12px;
  }

  .number-input {
    width: 84px;
    height: 42px;
    font-size: 16px;
  }
}
</style>
