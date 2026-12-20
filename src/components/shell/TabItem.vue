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
  <button
    class="tab"
    :class="{ active, preview: !tab.pinned }"
    :title="tooltip"
    @click="$emit('activate')"
  >
    <span class="tab-dot" :class="status" />
    <span class="tab-title">{{ tab.title }}</span>
    <span class="tab-close" title="Закрыть сессию" @click.stop="$emit('close')">
      <Icon name="x" :size="12" />
    </span>
  </button>
</template>

<style scoped>
.tab {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  white-space: nowrap;
  max-width: 240px;
}

.tab:hover {
  background: var(--hover-strong);
}

/* Фокус с клавиатуры: кольцо внутрь пилюли, не вокруг всей строки. */
.tab:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.tab.active {
  background: var(--tab-active-bg);
  color: var(--text);
  box-shadow: var(--tab-active-shadow);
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
  color: var(--text-faint);
  border-radius: 8px;
  padding: 2px;
}

.tab-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}
</style>
