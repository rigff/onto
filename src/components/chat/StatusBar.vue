<script setup lang="ts">
import { computed } from "vue";

import { useAutoScroll } from "../../lib/composables/useAutoScroll";
import {
  autonomyOf,
  autopilotDialogTabId,
  closeAutopilotDialog,
} from "../../lib/modules/autonomy";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import AutopilotControl from "./AutopilotControl.vue";
import AutopilotDialog from "./AutopilotDialog.vue";
import BackgroundProcesses from "./BackgroundProcesses.vue";
import ContextMeter from "./ContextMeter.vue";
import ModeSwitcher from "./ModeSwitcher.vue";
import TurnStatus from "./TurnStatus.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const { autoScrollEnabled, toggle: toggleAutoScroll } = useAutoScroll();

const props = defineProps<{ tab: SessionTab }>();

const turnActive = computed(() => props.tab.busy && props.tab.running);
/** Автопилот появляется в статус-баре только когда он запущен или на паузе. */
const autopilotState = computed(() => autonomyOf(props.tab.id));
/** Пока автопилот активен, переключатель режимов скрыт: единственный
 *  элемент про автопилот - его чип с поповером (никакого дубля «режим
 *  автопилота» рядом с чипом). */
const autopilotActive = computed(() => autopilotState.value?.status === "active");
</script>

<template>
  <footer class="status-bar">
    <TurnStatus v-if="turnActive" :tab="tab" />
    <span v-else class="status-state"><span class="status-dot" />ожидает</span>
    <span class="status-spacer" />
    <!-- Правый кластер через TransitionGroup: когда появляется или исчезает
         кнопка фоновых процессов, соседи плавно съезжают, а не телепортируются. -->
    <TransitionGroup name="status-item" tag="div" class="status-right">
    <button
      key="autoscroll"
      class="autoscroll-toggle"
      :class="{ active: autoScrollEnabled }"
      :aria-pressed="autoScrollEnabled"
      :aria-label="autoScrollEnabled ? 'Автоскролл включен' : 'Автоскролл выключен'"
      v-tooltip="autoScrollEnabled ? 'Автоскролл включен (клик - выключить)' : 'Автоскролл выключен (клик - включить)'"
      @click="toggleAutoScroll"
    >
      <Icon name="arrowDown" :size="12" />
      <span class="autoscroll-label">Автоскролл</span>
    </button>
    <ModeSwitcher v-if="!autopilotActive" key="mode" :tab="tab" />
    <AutopilotControl v-if="autopilotState" key="autopilot" :tab="tab" :state="autopilotState" />
    <ContextMeter key="context" :tab="tab" />
    <!-- Фоновые процессы у самого правого края: широкий поповер раскрывается
         влево и не упирается в границу области сессии даже в узком окне. -->
    <BackgroundProcesses v-if="tab.backgroundTasks.length > 0" key="background" :tab="tab" />
    </TransitionGroup>
    <AutopilotDialog
      v-if="autopilotDialogTabId === tab.id"
      :tab-id="tab.id"
      @close="closeAutopilotDialog"
    />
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

.status-right {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.status-right > * {
  flex-shrink: 0;
}

/* Появление и исчезновение кнопки фоновых процессов: сама кнопка мягко
   проявляется, оставшиеся элементы плавно едут на освободившееся место. */
.status-item-move {
  transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.status-item-enter-active,
.status-item-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.status-item-enter-from,
.status-item-leave-to {
  opacity: 0;
  transform: scale(0.8) translateX(6px);
}

.status-item-leave-active {
  position: absolute;
  right: 0;
  top: 50%;
  translate: 0 -50%;
}

.autoscroll-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 12px;
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.autoscroll-toggle:active {
  transform: scale(0.94);
}

.autoscroll-toggle:hover {
  color: var(--text);
  background: var(--hover);
}

.autoscroll-toggle.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.autoscroll-label {
  white-space: nowrap;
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

  .status-right {
    gap: 6px;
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
    width: 42px;
    height: 42px;
    padding: 0;
    border-radius: 10px;
  }

  /* На телефоне чип сворачивается до значка: состояние читается по
     aria-pressed и цвету, подпись остается в подсказке. */
  .autoscroll-label {
    display: none;
  }

  .autoscroll-toggle svg {
    width: 15px;
    height: 15px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .autoscroll-toggle:active {
    transform: none;
  }

  .status-item-move {
    transition: none;
  }

  .status-item-enter-from,
  .status-item-leave-to {
    transform: none;
  }
}
</style>
