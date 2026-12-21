<script setup lang="ts">
import { computed } from "vue";

import { TAB_STATUS_LABELS, tabStatus } from "../../lib/modules/tab-status";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

const props = defineProps<{ tab: SessionTab; active: boolean }>();

defineEmits<{ activate: []; close: [] }>();

const status = computed(() => tabStatus(props.tab));

/** Подсказка: имя, пометка просмотра и что происходит в сессии сейчас. */
const tooltip = computed(() => {
  const preview = props.tab.pinned ? "" : " (просмотр: закроется при переходе)";
  return `${props.tab.title}${preview} · ${TAB_STATUS_LABELS[status.value]}`;
});
</script>

<template>
  <div class="tab" :class="{ active, preview: !tab.pinned }" :title="tooltip">
    <button class="tab-main" @click="$emit('activate')">
      <span class="tab-dot" :class="status" />
      <span class="tab-title">{{ tab.title }}</span>
    </button>
    <button
      class="tab-close"
      :aria-label="`Закрыть вкладку «${tab.title}»`"
      title="Закрыть сессию"
      @click.stop="$emit('close')"
    >
      <Icon name="x" :size="12" />
    </button>
  </div>
</template>

<style scoped>
.tab {
  display: flex;
  align-items: center;
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  white-space: nowrap;
  max-width: 240px;
  min-width: 0;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.tab:hover {
  background: var(--hover-strong);
}

/* Фокус с клавиатуры: кольцо внутрь пилюли, не вокруг всей строки. */
.tab:has(:focus-visible) {
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.tab-main,
.tab-close {
  background: transparent;
  border: none;
  color: inherit;
}

.tab-main:focus-visible,
.tab-close:focus-visible {
  outline: none;
}

.tab-main {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px 6px 12px;
  min-width: 0;
  white-space: nowrap;
}

.tab.active {
  background: var(--tab-active-bg);
  color: var(--text);
  box-shadow: var(--tab-active-shadow);
}

.tab.active:has(:focus-visible) {
  box-shadow: var(--tab-active-shadow), inset 0 0 0 1px var(--accent-border);
}

/* Вкладка, открытая только посмотреть: закроется при переходе. */
.tab.preview .tab-title {
  font-style: italic;
}

.tab-dot {
  position: relative;
  top: 1px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-faint);
  flex-shrink: 0;
}

.tab-dot.working {
  background: var(--accent);
}

/* Мягко пульсирует только активная вкладка; у остальных точка статична. */
.tab.active .tab-dot.working {
  animation: pulse 2.2s ease-in-out infinite;
}

/* Сессия ждет ответа на вопрос или разрешение: спокойный заметный пульс. */
.tab-dot.question {
  background: var(--warning);
  animation: pulse 2.4s ease-in-out infinite;
}

.tab-dot.done {
  background: var(--green);
}

.tab-dot.error {
  background: var(--danger);
}

.tab-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab-close {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--text-faint);
  border-radius: 8px;
  padding: 2px;
  margin-right: 4px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.tab-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.tab-close:active {
  transform: scale(0.88);
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

@media (max-width: 720px) {
  .tab {
    min-height: 42px;
    max-width: 190px;
    border-radius: 13px;
    font-size: 15px;
  }

  .tab-main {
    padding: 9px 4px 9px 12px;
    gap: 8px;
  }

  .tab-dot {
    width: 9px;
    height: 9px;
  }

  /* Крестик крупнее пальца ради: площадка 34x34 внутри высоты вкладки. */
  .tab-close {
    padding: 11px;
    margin: -8px -2px -8px 0;
    border-radius: 10px;
  }

  .tab-close svg {
    width: 15px;
    height: 15px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tab-close:active {
    transform: none;
  }
}
</style>
