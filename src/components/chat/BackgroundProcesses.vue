<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { registerOverlay } from "../../lib/modules/overlay-stack";
import { clearFinishedBackgroundTasks } from "../../lib/modules/session-manager";
import type { BackgroundTask, SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";
import BackgroundTaskItem from "./BackgroundTaskItem.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

type TaskFilter = "all" | "active" | "finished";

const FILTERS: Array<{ value: TaskFilter; label: string }> = [
  { value: "all", label: "Все" },
  { value: "active", label: "Активные" },
  { value: "finished", label: "Завершенные" },
];

const open = ref(false);
const filter = ref<TaskFilter>("all");

// Открытый поповер - верхний оверлей: Esc закрывает его, а не прерывает ход.
let disposeOverlay: (() => void) | null = null;
watch(open, (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (value) disposeOverlay = registerOverlay(() => { open.value = false; });
});
onBeforeUnmount(() => disposeOverlay?.());

const activeCount = computed(
  () => props.tab.backgroundTasks.filter((task) => task.status === "running").length,
);
const finishedCount = computed(() => props.tab.backgroundTasks.length - activeCount.value);

function countFor(value: TaskFilter): number {
  if (value === "active") return activeCount.value;
  if (value === "finished") return finishedCount.value;
  return props.tab.backgroundTasks.length;
}

/** Активные сверху, затем завершенные от новых к старым. */
const visibleTasks = computed<BackgroundTask[]>(() => {
  const matches = props.tab.backgroundTasks.filter((task) => {
    if (filter.value === "active") return task.status === "running";
    if (filter.value === "finished") return task.status !== "running";
    return true;
  });
  return [...matches].sort((left, right) => {
    const leftRank = left.status === "running" ? 0 : 1;
    const rightRank = right.status === "running" ? 0 : 1;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return leftRank === 0 ? left.startedAt - right.startedAt : right.startedAt - left.startedAt;
  });
});

function emptyLabel(): string {
  if (filter.value === "active") return "Активных процессов нет";
  if (filter.value === "finished") return "Завершенных процессов нет";
  return "Фоновых процессов нет";
}
</script>

<template>
  <div class="bg-processes">
    <button
      class="bg-toggle"
      :class="{ active: open, running: activeCount > 0 }"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="`Фоновые процессы: ${tab.backgroundTasks.length}${activeCount > 0 ? `, работает ${activeCount}` : ''}`"
      v-tooltip="`Фоновые процессы: ${tab.backgroundTasks.length}${activeCount > 0 ? `, работает ${activeCount}` : ''}`"
      @click="open = !open"
    >
      <span v-if="activeCount > 0" class="bg-live-dot" />
      <Icon name="terminal" :size="13" />
      <span class="bg-count"><RollingCount :value="tab.backgroundTasks.length" /></span>
    </button>
    <Transition name="bg-fade">
      <div v-if="open" class="bg-backdrop" @click="open = false" />
    </Transition>
    <Transition name="bg-pop">
      <div v-if="open" class="bg-popover" role="dialog" aria-label="Фоновые процессы">
        <div class="popover-header">
          <span class="popover-title">Фоновые процессы</span>
          <button
            v-if="finishedCount > 0"
            class="clear-finished"
            v-tooltip="'Убрать завершенные из списка'"
            @click="clearFinishedBackgroundTasks(tab.id)"
          >
            Очистить завершенные
          </button>
        </div>
        <div class="filter-row">
          <button
            v-for="item in FILTERS"
            :key="item.value"
            class="filter-chip"
            :class="{ active: filter === item.value }"
            :aria-pressed="filter === item.value"
            @click="filter = item.value"
          >
            {{ item.label }} {{ countFor(item.value) }}
          </button>
        </div>
        <div class="popover-list">
          <BackgroundTaskItem
            v-for="task in visibleTasks"
            :key="task.id"
            :tab-id="tab.id"
            :task="task"
            :process-alive="tab.running"
          />
          <p v-if="visibleTasks.length === 0" class="popover-empty">{{ emptyLabel() }}</p>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.bg-processes {
  position: relative;
  display: inline-flex;
}

.bg-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.bg-toggle:active {
  transform: scale(0.94);
}

.bg-toggle:hover,
.bg-toggle.active {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.bg-toggle.running,
.bg-toggle.running:hover,
.bg-toggle.running.active {
  color: var(--accent);
}

.bg-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 2.4s ease-in-out infinite;
}

.bg-count {
  line-height: 1;
}

.bg-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

.bg-popover {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 41;
  width: min(460px, calc(var(--viewport-w, 100vw) * 78 / 100));
  max-height: min(calc(var(--viewport-h, 100vh) * 60 / 100), 520px);
  display: flex;
  flex-direction: column;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  transform-origin: bottom right;
}

.bg-pop-enter-active,
.bg-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.bg-pop-enter-from,
.bg-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}

.bg-fade-enter-active,
.bg-fade-leave-active {
  transition: opacity 0.15s ease;
}

.bg-fade-enter-from,
.bg-fade-leave-to {
  opacity: 0;
}

.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px 6px;
}

.popover-title {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.clear-finished {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 11px;
  transition: color 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.clear-finished:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--text-faint);
}

.filter-row {
  display: flex;
  gap: 4px;
  padding: 0 12px 8px;
}

.filter-chip {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11px;
  transition: color 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.filter-chip:hover {
  color: var(--text);
}

.filter-chip.active {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.popover-list {
  overflow-y: auto;
  padding: 0 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* В скролл-колонке flex-дети по умолчанию сжимаются в полоски. */
.popover-list > * {
  flex-shrink: 0;
}

.popover-empty {
  margin: 6px 4px 10px;
  color: var(--text-faint);
  font-size: 12px;
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

@media (max-width: 720px) {
  /* На телефоне чип фоновых процессов и элементы поповера - мишени 42px. */
  .bg-toggle {
    min-height: 42px;
    padding: 9px 10px;
    gap: 5px;
  }

  .bg-toggle svg {
    width: 16px;
    height: 16px;
  }

  .bg-popover {
    width: min(360px, calc(var(--viewport-w, 100vw) - 24px));
  }

  .filter-chip {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .clear-finished {
    min-height: 42px;
    padding: 8px 10px;
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bg-toggle:active {
    transform: none;
  }

  .bg-live-dot {
    animation: none;
  }

  .bg-pop-enter-from,
  .bg-pop-leave-to {
    transform: none;
  }
}
</style>
