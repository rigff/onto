<script setup lang="ts">
import { computed } from "vue";

import { useAutoScroll } from "../../lib/composables/useAutoScroll";
import { contextWindowForModel } from "../../lib/modules/context-window";
import { formatDuration } from "../../lib/modules/timestamps";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import BackgroundProcesses from "./BackgroundProcesses.vue";
import ModeSwitcher from "./ModeSwitcher.vue";
import TurnStatus from "./TurnStatus.vue";

const { autoScrollEnabled, toggle: toggleAutoScroll } = useAutoScroll();

const props = defineProps<{ tab: SessionTab }>();

const turnActive = computed(() => props.tab.busy && props.tab.running);

const contextLabel = computed(() => {
  const used = props.tab.contextUsed;
  if (!used) return null;
  const window =
    contextWindowForModel(props.tab.contextModel) ??
    contextWindowForModel(props.tab.model) ??
    props.tab.contextWindow;
  const suffix = window ? `/${formatTokens(window)}` : "";
  return `контекст ${formatTokens(used)}${suffix}`;
});

const costLabel = computed(() => {
  const cost = props.tab.lastTurn?.costUsd;
  return cost === undefined ? null : `$${cost.toFixed(2)}`;
});

const durationLabel = computed(() => {
  const ms = props.tab.lastTurn?.durationMs;
  return ms === undefined ? null : formatDuration(ms);
});

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${trimZero((count / 1_000_000).toFixed(1))}M`;
  if (count >= 1000) return `${trimZero((count / 1000).toFixed(1))}k`;
  return String(count);
}

function trimZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value;
}
</script>

<template>
  <footer class="status-bar">
    <TurnStatus v-if="turnActive" :tab="tab" />
    <span v-else class="status-state"><span class="status-dot" />ожидает</span>
    <span v-if="turnActive && tab.thinkingTokens" class="status-chip">
      {{ tab.thinkingTokens }} ток.
    </span>
    <ModeSwitcher :tab="tab" />
    <button
      class="autoscroll-toggle"
      :class="{ active: autoScrollEnabled }"
      :title="autoScrollEnabled ? 'Автоскролл включён (клик - выключить)' : 'Автоскролл выключен (клик - включить)'"
      @click="toggleAutoScroll"
    >
      <Icon name="arrowDown" :size="12" />
    </button>
    <span class="status-spacer" />
    <span v-if="contextLabel" class="status-chip">{{ contextLabel }}</span>
    <span v-if="costLabel" class="status-chip">{{ costLabel }}</span>
    <span v-if="durationLabel" class="status-chip">{{ durationLabel }}</span>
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

.status-chip {
  white-space: nowrap;
}

.autoscroll-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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

/* В узкой колонке прячем необязательные чипы контекста/стоимости/времени. */
@container (max-width: 540px) {
  .status-chip {
    display: none;
  }
}
</style>
