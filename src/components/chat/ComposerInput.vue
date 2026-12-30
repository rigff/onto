<script setup lang="ts">
import { computed, ref } from "vue";

import { useComposerResize } from "../../lib/composables/useComposerResize";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{
  placeholder: string;
  /** Идет диктовка: поле только для чтения и подсвечено как запись. */
  recording: boolean;
}>();

defineEmits<{
  keydown: [event: KeyboardEvent];
  paste: [event: ClipboardEvent];
}>();

const text = defineModel<string>({ required: true });
const inputElement = ref<HTMLTextAreaElement | null>(null);
const {
  resizingComposer,
  startResize,
  resetHeight,
  resizeBy,
  height: composerHeight,
  maxHeight: composerMaxHeight,
} = useComposerResize(inputElement);
/** Ввод начинается с "!": это shell-команда, а не сообщение модели. */
const shellMode = computed(() => text.value.trim().startsWith("!"));

/** Позиция каретки: запись голоса дописывает транскрипт именно сюда. */
function caretPosition(): number {
  return inputElement.value?.selectionStart ?? text.value.length;
}

/** Возвращает фокус и каретку после вставленного транскрипта. */
function focusAt(position: number): void {
  const element = inputElement.value;
  if (!element) return;
  element.focus();
  element.setSelectionRange(position, position);
}

/** Клавиши на ручке высоты: вверх/вниз - шаг 16px, Home - обычная высота. */
function onHandleKeydown(event: KeyboardEvent): void {
  if (event.key === "ArrowUp") {
    event.preventDefault();
    resizeBy(16);
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    resizeBy(-16);
  } else if (event.key === "Home") {
    event.preventDefault();
    resetHeight();
  }
}

defineExpose({ caretPosition, focusAt });
</script>

<template>
  <div class="input-wrap" :class="{ 'shell-mode': shellMode, recording }">
    <textarea
      ref="inputElement"
      v-model="text"
      class="input"
      rows="2"
      :placeholder="placeholder"
      :readonly="recording"
      @keydown="$emit('keydown', $event)"
      @paste="$emit('paste', $event)"
    />
    <span
      class="resize-handle"
      :class="{ dragging: resizingComposer }"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Высота поля ввода"
      :aria-valuenow="composerHeight"
      aria-valuemin="56"
      :aria-valuemax="composerMaxHeight || undefined"
      tabindex="0"
      v-tooltip="'Потяните вверх или стрелками измените высоту поля; двойной клик - обычная'"
      @pointerdown.prevent="startResize"
      @dblclick="resetHeight"
      @keydown="onHandleKeydown"
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2 4h8M2 8h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      </svg>
    </span>
  </div>
</template>

<style scoped>
.input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
}

.resize-handle {
  position: absolute;
  top: 3px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 18px;
  border-radius: 4px;
  color: var(--text-faint);
  cursor: ns-resize;
  opacity: 0;
  transition: opacity 0.15s ease, color 0.15s ease, background 0.15s ease;
}

/* Ручка видна при наведении на поле, во время перетаскивания и в фокусе. */
.input-wrap:hover .resize-handle,
.resize-handle.dragging,
.resize-handle:focus {
  opacity: 1;
}

.resize-handle:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 0;
}

.resize-handle:hover,
.resize-handle.dragging {
  color: var(--text);
  background: var(--hover);
}

.input {
  flex: 1;
  min-width: 0;
  width: 100%;
  resize: none;
  min-height: 56px;
  max-height: calc(var(--viewport-h, 100vh) * 50 / 100);
  padding: 10px 12px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  outline: none;
  line-height: 1.4;
  font-family: inherit;
  font-size: 14px;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

.input:hover:not(:focus) {
  border-color: var(--border-strong);
}

.input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.input-wrap.shell-mode .input,
.input-wrap.shell-mode .input:focus {
  border-color: var(--warning);
  background: var(--warning-soft);
  box-shadow: 0 0 0 3px var(--warning-soft);
  font-family: var(--mono);
  font-size: 13px;
}

/* Идет диктовка: поле подсвечено акцентом, как и дышащая кнопка микрофона. */
.input-wrap.recording .input {
  border-color: var(--accent);
  background: var(--bg);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

@media (max-width: 720px) {
  /* Поле ввода во всю ширину строкой выше, кнопки под ним: на узком экране
     четыре круглые кнопки в одной строке сжимали поле до пары букв. */
  .input-wrap {
    order: -1;
    flex-basis: 100%;
  }

  .input {
    min-height: 44px;
    padding: 10px 12px;
    /* 16px обязательны: iOS Safari зумит страницу на полях меньше. */
    font-size: 16px;
    /* Поле растет по мере набора, а пустое занимает одну строку: лента
       над композером на телефоне получает больше высоты. */
    field-sizing: content;
    /* Длинное письмо прокручивается внутри поля и не съедает ленту. */
    max-height: calc(var(--viewport-h, 100vh) * 30 / 100);
  }

  .input-wrap.shell-mode .input {
    font-size: 16px;
  }

  /* Ручка высоты нужна мыши; на тач-экране только мешает полю. */
  .resize-handle {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .input {
    transition: none;
  }
}
</style>
