<script setup lang="ts">
import { computed } from "vue";

import { useAutoScroll } from "../../lib/composables/useAutoScroll";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import BackgroundProcesses from "./BackgroundProcesses.vue";
import ContextMeter from "./ContextMeter.vue";
import ModeSwitcher from "./ModeSwitcher.vue";
import TurnStatus from "./TurnStatus.vue";

const { autoScrollEnabled, toggle: toggleAutoScroll } = useAutoScroll();

const props = defineProps<{ tab: SessionTab }>();

const turnActive = computed(() => props.tab.busy && props.tab.running);
</script>

<template>
  <footer class="status-bar">
    <TurnStatus v-if="turnActive" :tab="tab" />
    <span v-else class="status-state"><span class="status-dot" />ожидает</span>
    <span class="status-spacer" />
    <button
      class="autoscroll-toggle"
      :class="{ active: autoScrollEnabled }"
      :title="autoScrollEnabled ? 'Автоскролл включён (клик - выключить)' : 'Автоскролл выключен (клик - включить)'"
      @click="toggleAutoScroll"
    >
      <Icon name="arrowDown" :size="12" />
    </button>
    <ModeSwitcher :tab="tab" />
    <ContextMeter :tab="tab" />
    <!-- Фоновые процессы у самого правого края: широкий поповер раскрывается
         влево и не упирается в границу области сессии даже в узком окне. -->
    <BackgroundProcesses v-if="tab.backgroundTasks.length > 0" :tab="tab" />
  </footer>
</template>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 16px;
  background: var(--strip);
  border-top: 1px solid var(--border);
  color: var(--text-faint);
  font-size: 12px;
  user-select: none;
}

.status-state {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-dim);
}

.status-dot {
  position: relative;
  top: 1px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
}

.status-bar > * {
  flex-shrink: 0;
}

.status-bar > :deep(.turn-status) {
  min-width: 0;
}

.autoscroll-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
}

.autoscroll-toggle:hover {
  color: var(--text);
  background: var(--hover);
}

.autoscroll-toggle.active {
  color: var(--accent);
  background: var(--accent-soft);
}

.status-spacer {
  flex: 1;
}

@media (max-width: 720px) {
  .status-bar {
    gap: 6px;
    min-height: 42px;
    padding: 4px 10px;
    font-size: 13px;
  }

  /* На телефоне главная подпись статуса забирает свободную ширину:
     распорка не нужна, а кнопки и индикаторы не сжимаются. */
  .status-spacer {
    display: none;
  }

  .status-bar > :deep(.turn-status),
  .status-bar > .status-state {
    flex: 1 1 auto;
    min-width: 0;
  }

  .status-dot {
    width: 8px;
    height: 8px;
  }

  .autoscroll-toggle {
    width: 36px;
    height: 36px;
    border-radius: 10px;
  }

  .autoscroll-toggle svg {
    width: 15px;
    height: 15px;
  }
}
</style>
