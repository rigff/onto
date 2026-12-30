<script setup lang="ts">
import { ref } from "vue";
import type { ComponentPublicInstance } from "vue";

import { renameSession } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

const editing = ref(false);
const draft = ref("");

let selectPending = false;
let selectJustSet = false;

function begin(): void {
  draft.value = props.tab.title;
  editing.value = true;
  selectPending = true;
}

function captureInput(element: Element | ComponentPublicInstance | null): void {
  if (!(element instanceof HTMLInputElement)) return;
  element.focus();
  // Выделяем только при появлении поля, иначе каждый ререндер при вводе
  // заново выделял бы весь текст и затирал его следующей буквой.
  if (selectPending) {
    selectPending = false;
    requestAnimationFrame(() => {
      element.select();
      selectJustSet = true;
    });
  }
}

/** Первый mousedown по полю не снимает выделение, следующий ставит каретку. */
function onTitleMouseDown(event: MouseEvent): void {
  if (!selectJustSet) return;
  selectJustSet = false;
  event.preventDefault();
}

function commit(): void {
  if (!editing.value) return;
  editing.value = false;
  renameSession(props.tab.id, draft.value);
}

function cancel(): void {
  editing.value = false;
}
</script>

<template>
  <span class="session-title">
    <input
      v-if="editing"
      :ref="captureInput"
      v-model="draft"
      class="title-input"
      @keydown.enter.prevent="commit"
      @keydown.esc.prevent="cancel"
      @mousedown="onTitleMouseDown"
      @blur="commit"
    />
    <template v-else>
      <span class="title-text" v-tooltip="`${tab.title} · Двойной клик - переименовать`" @dblclick="begin">{{ tab.title }}</span>
      <button class="rename" v-tooltip="'Переименовать сессию'" @click="begin">
        <Icon name="pencil" :size="12" />
      </button>
    </template>
  </span>
</template>

<style scoped>
.session-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  /* Имя сессии - заголовок уровня Title из DESIGN.md: 16px/1.3 на десктопе. */
  font-size: 16px;
  line-height: 1.3;
}

.title-text {
  min-width: 0;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.title-input {
  min-width: 180px;
  padding: 1px 6px;
  background: var(--bg);
  border: 1px solid var(--accent);
  border-radius: 6px;
  outline: none;
  font-size: inherit;
  font-weight: 600;
}

.rename {
  display: inline-flex;
  /* Мишень 24x24 при прежнем месте в строке: отрицательный отступ гасит прирост. */
  padding: 6px;
  margin: -4px;
  border-radius: 6px;
  background: transparent;
  border: none;
  color: var(--text-faint);
  opacity: 0;
  transition:
    opacity 0.15s ease,
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.session-title:hover .rename,
.rename:focus-visible {
  opacity: 1;
}

.rename:hover {
  color: var(--text);
  background: var(--hover);
}

.rename:active {
  transform: scale(0.9);
}

@media (max-width: 720px) {
  .title-input {
    min-width: 0;
    width: 100%;
    padding: 6px 8px;
  }

  /* Карандаш на тач-экране не прячем за наведением: переименование
     доступно всегда, площадка удобна для пальца. */
  .rename {
    padding: 14px;
    margin: -12px 0;
    opacity: 1;
  }

  .rename svg {
    width: 14px;
    height: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rename:active {
    transform: none;
  }
}
</style>
