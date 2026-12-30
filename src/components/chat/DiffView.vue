<script setup lang="ts">
import { computed } from "vue";

import type { DiffLine } from "../../lib/modules/diff";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{
  lines: DiffLine[];
  filePath: string;
  /** Кнопка «В редакторе» в полосе файла (только окно Tauri). */
  canOpenInEditor?: boolean;
  /** Скрыть путь в полосе: карточка инструмента уже показывает его в шапке. */
  hidePath?: boolean;
}>();
const emit = defineEmits<{ openEditor: [] }>();
const showBar = computed(() => props.hidePath !== true || props.canOpenInEditor === true);
</script>

<template>
  <div class="diff-view">
    <div v-if="showBar" class="diff-file">
      <span v-if="hidePath !== true" class="diff-file-path">{{ filePath }}</span>
      <button
        v-if="canOpenInEditor"
        class="diff-editor"
        type="button"
        v-tooltip="'Открыть файл в редакторе'"
        aria-label="Открыть файл в редакторе"
        @click="emit('openEditor')"
      >
        <Icon class="row-icon" name="code" :size="12" />
        <span>В редакторе</span>
      </button>
    </div>
    <div class="diff-lines">
      <div v-for="(line, index) in lines" :key="index" class="diff-line" :class="line.kind">
        <span class="diff-sign">{{ line.kind === "add" ? "+" : line.kind === "del" ? "-" : " " }}</span>
        <span class="diff-text">{{ line.text }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-view {
  font-family: var(--mono);
  font-size: 12px;
}

.diff-file {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  color: var(--text-faint);
  border-bottom: 1px solid var(--border);
}

.diff-file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diff-editor {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  margin-left: auto;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-family: var(--font);
  font-size: 12px;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease,
    transform 0.12s ease;
}

.diff-editor:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.diff-editor:active {
  transform: scale(0.96);
}

.diff-lines {
  max-height: 360px;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 4px 0;
}

/* Длинные строки переносятся, а не уезжают в горизонтальный скролл:
   иначе подсветка +/- обрывается по ширине окна, а начало строки теряется
   за левым краем. Отступы кода при переносе сохраняются (pre-wrap). */
.diff-line {
  display: flex;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: 0 12px 0 8px;
  line-height: 1.5;
}

.diff-sign {
  width: 14px;
  flex-shrink: 0;
  color: var(--text-faint);
}

.diff-text {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.diff-line.add {
  background: var(--green-soft);
  color: var(--green);
}

.diff-line.add .diff-sign {
  color: var(--green);
}

.diff-line.del {
  background: rgba(243, 139, 168, 0.12);
  color: var(--danger);
}

.diff-line.del .diff-sign {
  color: var(--danger);
}

.diff-line.same {
  color: var(--text-dim);
}

@media (max-width: 720px) {
  .diff-editor {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .diff-editor {
    transition: none;
  }

  .diff-editor:active {
    transform: none;
  }
}
</style>
