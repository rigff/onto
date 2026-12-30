<script setup lang="ts">
import type { FileNotice } from "../../lib/composables/useMessageFileActions";
import {
  messageFilesSource,
  messageFilesView,
  setMessageFilesSource,
  setMessageFilesView,
  type MessageFilesSource,
  type MessageFilesView,
} from "../../lib/modules/message-files-settings";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

defineProps<{
  selectedCount: number;
  visibleCount: number;
  copyShortcut: string;
  canReveal: boolean;
  notice: FileNotice | null;
}>();

defineEmits<{
  copyFiles: [];
  copyPaths: [];
  clearSelection: [];
  selectAll: [];
}>();

const SOURCE_OPTIONS: {
  value: MessageFilesSource;
  label: string;
  title: string;
  icon: "layers" | "wrench" | "text";
}[] = [
  { value: "all", label: "Все", title: "Файлы из действий и из текста ответа", icon: "layers" },
  { value: "tools", label: "Действия", title: "Файлы из вызовов инструментов", icon: "wrench" },
  { value: "mentions", label: "Текст", title: "Файлы, упомянутые в тексте ответа", icon: "text" },
];
const VIEW_OPTIONS: { value: MessageFilesView; label: string; icon: "grid" | "list" }[] = [
  { value: "tiles", label: "Плиткой", icon: "grid" },
  { value: "list", label: "Списком", icon: "list" },
];
</script>

<template>
  <div class="files-toolbar">
    <div class="files-segment" role="group" aria-label="Источник файлов">
      <button
        v-for="option in SOURCE_OPTIONS"
        :key="option.value"
        class="segment-button"
        :class="{ active: messageFilesSource === option.value }"
        :aria-pressed="messageFilesSource === option.value"
        v-tooltip="option.title"
        @click="setMessageFilesSource(option.value)"
      >
        <Icon :name="option.icon" :size="13" />
        {{ option.label }}
      </button>
    </div>
    <div class="files-segment" role="group" aria-label="Вид списка файлов">
      <button
        v-for="option in VIEW_OPTIONS"
        :key="option.value"
        class="segment-button segment-icon"
        :class="{ active: messageFilesView === option.value }"
        :aria-pressed="messageFilesView === option.value"
        :aria-label="option.label"
        v-tooltip="option.label"
        @click="setMessageFilesView(option.value)"
      >
        <Icon :name="option.icon" :size="13" />
      </button>
    </div>
    <div v-if="selectedCount > 0" class="files-selection" role="group" aria-label="Выбранные файлы">
      <span class="files-selected-count" aria-live="polite">Выбрано: {{ selectedCount }}</span>
      <button
        class="files-copy-files"
        v-tooltip="canReveal ? 'Скопировать выбранные файлы в буфер обмена' : 'Скопировать пути выбранных файлов'"
        @click="$emit('copyFiles')"
      >
        <Icon name="copy" :size="13" />
        <span>{{ canReveal ? "Копировать" : "Копировать пути" }}</span>
        <kbd>{{ copyShortcut }}</kbd>
      </button>
      <button
        v-if="canReveal"
        class="files-copy-paths"
        v-tooltip="'Скопировать пути текстом'"
        @click="$emit('copyPaths')"
      >
        Пути текстом
      </button>
      <button
        class="files-clear"
        aria-label="Очистить выделение"
        v-tooltip="'Очистить выделение'"
        @click="$emit('clearSelection')"
      >
        <Icon name="x" :size="12" />
      </button>
    </div>
    <button
      v-else
      class="files-text-button"
      :disabled="visibleCount === 0"
      v-tooltip="`Выбрать все видимые файлы: ${visibleCount}`"
      @click="$emit('selectAll')"
    >
      Выбрать все
    </button>
    <span v-if="notice" class="files-notice" :class="notice.severity" role="status" v-tooltip="notice.detail">
      {{ notice.text }}
    </span>
  </div>
</template>

<style scoped>
.files-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* Сегменты по стандарту настроек: трек surface-high, радиусы 10/7, шрифт 13px. */
.files-segment {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-high);
}

.segment-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.25;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.segment-button:hover {
  color: var(--text);
}

.segment-button.active {
  background: var(--tab-active-bg);
  color: var(--accent);
  box-shadow: var(--tab-active-shadow);
  font-weight: 500;
}

.segment-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.segment-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
}

.files-text-button {
  padding: 5px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.files-text-button:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover-strong);
}

.files-text-button:disabled {
  opacity: 0.4;
  cursor: default;
}

.files-text-button:focus-visible,
.files-copy-paths:focus-visible,
.files-clear:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

/* Действия выбранного живут в строке тулбара (на месте «Выбрать все»),
   поэтому первый выбор не сдвигает сетку. */
.files-selection {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 3px 4px 3px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
}

.files-selected-count {
  margin-right: 2px;
  color: var(--text);
  font-weight: 500;
  white-space: nowrap;
}

.files-copy-files {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 4px 9px;
  border: 1px solid var(--accent-border);
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.files-copy-files:hover {
  background: var(--accent-fill);
  border-color: var(--accent-fill);
  color: var(--on-accent);
}

.files-copy-files:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.files-copy-files kbd {
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 15px;
}

.files-copy-paths,
.files-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.files-clear {
  width: 28px;
  height: 28px;
  padding: 0;
}

.files-copy-paths:hover,
.files-clear:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.files-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
  min-width: 0;
}

.files-notice.warn {
  color: var(--warning);
}

.files-notice.error {
  color: var(--danger);
}

@media (prefers-reduced-motion: reduce) {
  .segment-button,
  .files-text-button,
  .files-copy-files,
  .files-copy-paths,
  .files-clear {
    transition: none;
  }
}

@media (max-width: 720px) {
  .files-toolbar {
    gap: 6px;
  }

  /* На тач нет ховера: в тулбаре остаются источник и вид в одну строку,
     выбор идет тапом по чекбоксу, действия появляются при выборе. */
  .files-text-button {
    display: none;
  }

  .segment-button {
    min-height: 42px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .segment-icon {
    width: 42px;
    height: 42px;
    padding: 0;
  }

  .files-copy-paths {
    min-height: 42px;
    padding: 6px 8px;
    font-size: 13px;
  }

  .files-clear {
    width: 42px;
    height: 42px;
    padding: 0;
  }

  .files-copy-files {
    min-height: 42px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .files-copy-files kbd {
    display: none;
  }
}
</style>
