<script setup lang="ts">
import { computed, ref } from "vue";

import { formatModelSize, type VoiceModelRow } from "../../lib/modules/voice-models";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{
  row: VoiceModelRow;
  downloading: boolean;
  deleting: boolean;
  /** Идет другая операция с диском: чужие кнопки неактивны. */
  busy: boolean;
}>();

const emit = defineEmits<{ download: []; select: []; remove: [] }>();

const sizeLabel = computed(() => formatModelSize(props.row.sizeBytes));

/** Удаление файла модели необратимо: подтверждаем прямо в строке. */
const confirmingRemove = ref(false);

function confirmRemove(): void {
  confirmingRemove.value = false;
  emit("remove");
}
</script>

<template>
  <div class="model-row" :class="{ active: row.selected }">
    <div class="model-info">
      <div class="model-title-line">
        <span class="model-code">{{ row.code }}</span>
        <span v-if="row.selected" class="model-badge">
          <Icon name="check" :size="12" />
          Основная
        </span>
      </div>
      <span class="model-languages">{{ row.languages }}</span>
    </div>
    <span v-if="sizeLabel" class="model-size">{{ sizeLabel }}</span>
    <div class="model-actions">
      <button
        v-if="!row.installed"
        class="download-button"
        :disabled="busy"
        @click="emit('download')"
      >
        <Icon
          :name="downloading ? 'refresh' : 'download'"
          :size="15"
          :class="{ spinning: downloading }"
        />
        {{ downloading ? "Скачивание..." : "Скачать" }}
      </button>
      <template v-else>
        <button
          v-if="!row.selected"
          class="select-button"
          :disabled="busy"
          v-tooltip="'Использовать эту модель для распознавания'"
          @click="emit('select')"
        >
          Применить
        </button>
        <template v-if="confirmingRemove">
          <span class="delete-confirm-text">Удалить?</span>
          <button
            class="delete-confirm-cancel"
            :disabled="busy"
            @click="confirmingRemove = false"
          >
            Отмена
          </button>
          <button class="delete-confirm-apply" :disabled="busy" @click="confirmRemove">
            Удалить
          </button>
        </template>
        <button
          v-else
          class="delete-button"
          :disabled="busy"
          :aria-label="`Удалить модель ${row.code} с диска`"
          v-tooltip="'Удалить с диска'"
          @click="confirmingRemove = true"
        >
          <Icon
            :name="deleting ? 'refresh' : 'trash'"
            :size="15"
            :class="{ spinning: deleting }"
          />
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.model-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  border-radius: 10px;
  min-width: 0;
}

.model-row.active {
  background: var(--accent-soft);
}

.model-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.model-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.model-code {
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
}

.model-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-glow);
  color: var(--accent);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
}

.model-languages {
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.model-size {
  color: var(--text-dim);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.model-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.download-button,
.select-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: transparent;
  color: var(--accent);
  font-size: 13px;
  white-space: nowrap;
}

.download-button:hover:not(:disabled),
.select-button:hover:not(:disabled) {
  background: var(--accent-soft);
}

.download-button:disabled,
.select-button:disabled,
.delete-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.delete-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-faint);
}

.delete-button:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.delete-confirm-text {
  color: var(--text-dim);
  font-size: 12px;
}

.delete-confirm-cancel,
.delete-confirm-apply {
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 12px;
  white-space: nowrap;
}

.delete-confirm-cancel {
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-dim);
}

.delete-confirm-apply {
  border: 1px solid var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
}

.spinning {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Телефон: кнопки строки - удобные мишени для пальца. */
@media (max-width: 720px) {
  .model-row {
    padding: 10px 8px;
    gap: 10px;
  }

  .download-button,
  .select-button {
    min-height: 42px;
    padding: 6px 12px;
  }

  .delete-button {
    width: 42px;
    height: 42px;
  }

  .delete-confirm-cancel,
  .delete-confirm-apply {
    min-height: 42px;
    padding: 4px 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinning {
    animation: none;
  }
}
</style>
