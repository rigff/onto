<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { contextWindowForModel, formatTokenCount } from "../../lib/modules/context-window";
import type { SessionTab } from "../../lib/types";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

interface Segment {
  key: string;
  label: string;
  value: number;
  className: string;
}

const meterElement = ref<HTMLElement | null>(null);
const open = ref(false);

const used = computed(() => props.tab.contextUsed ?? 0);
const windowSize = computed(
  () =>
    contextWindowForModel(props.tab.contextModel) ??
    contextWindowForModel(props.tab.model) ??
    props.tab.contextWindow,
);
const percent = computed(() => {
  if (!windowSize.value) return 0;
  return Math.min(100, Math.max(0, (used.value / windowSize.value) * 100));
});
const percentLabel = computed(() => {
  if (!windowSize.value) return "";
  const value = percent.value;
  if (value > 0 && value < 0.1) return "<0.1%";
  const fixed = value.toFixed(1);
  return `${fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed}%`;
});
const levelClass = computed(() => {
  if (percent.value >= 90) return "critical";
  if (percent.value >= 75) return "high";
  return "";
});
const freeTokens = computed(() =>
  windowSize.value !== undefined ? Math.max(0, windowSize.value - used.value) : undefined,
);
const ariaLabel = computed(() => {
  if (!windowSize.value) return `Использование контекста: ${formatTokenCount(used.value)}`;
  return `Использование контекста: ${formatTokenCount(used.value)} из ${formatTokenCount(windowSize.value)} (${percentLabel.value})`;
});

const segments = computed<Segment[]>(() => {
  const breakdown = props.tab.contextBreakdown;
  const list: Segment[] = breakdown
    ? [
        { key: "input", label: "Вход", value: breakdown.input, className: "seg-input" },
        { key: "cache-read", label: "Из кэша", value: breakdown.cacheRead, className: "seg-cache-read" },
        {
          key: "cache-create",
          label: "Запись в кэш",
          value: breakdown.cacheCreation,
          className: "seg-cache-create",
        },
      ]
    : [{ key: "used", label: "Занято", value: used.value, className: "seg-input" }];
  return list.filter((segment) => segment.value > 0);
});

const modelName = computed(() => props.tab.contextModel ?? props.tab.model);

function segmentWidth(value: number): string {
  const total = windowSize.value ?? 0;
  if (total <= 0) return "0%";
  return `${Math.min(100, (value / total) * 100)}%`;
}

function toggle(): void {
  open.value = !open.value;
}

function close(): void {
  open.value = false;
}

function onDocumentPointerDown(event: PointerEvent): void {
  const element = meterElement.value;
  if (!element || (event.target instanceof Node && element.contains(event.target))) return;
  open.value = false;
}

/** Escape закрывает плашку раньше глобального обработчика: ход не прерывается. */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  close();
}

let listening = false;

function bindOutsideListener(active: boolean): void {
  if (active === listening) return;
  listening = active;
  if (active) {
    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    document.addEventListener("keydown", onDocumentKeydown, true);
  } else {
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    document.removeEventListener("keydown", onDocumentKeydown, true);
  }
}

watch(open, (value) => bindOutsideListener(value), { immediate: true });
onBeforeUnmount(() => bindOutsideListener(false));
</script>

<template>
  <div v-if="used > 0" ref="meterElement" class="context-meter" :class="levelClass">
    <button
      type="button"
      class="context-chip"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="ariaLabel"
      @click="toggle"
    >
      <span class="context-metric" aria-hidden="true">
        <span class="metric-used">{{ formatTokenCount(used) }}</span>
        <template v-if="windowSize">
          <span class="metric-sep">/</span>
          <span class="metric-window">{{ formatTokenCount(windowSize) }}</span>
        </template>
        <span v-if="percentLabel" class="metric-percent">{{ percentLabel }}</span>
      </span>
      <span v-if="windowSize" class="context-mini-bar" aria-hidden="true">
        <span v-if="percent > 0" class="context-mini-fill" :style="{ width: `${percent}%` }" />
      </span>
    </button>

    <Transition name="context-pop">
      <div v-if="open" class="context-popover" role="dialog" aria-label="Использование контекста">
        <div class="popover-head">
          <span class="popover-title">Контекст</span>
          <span v-if="percentLabel" class="popover-percent">{{ percentLabel }}</span>
        </div>
        <div v-if="windowSize" class="context-big-bar">
          <span
            v-for="segment in segments"
            :key="segment.key"
            class="context-big-segment"
            :class="segment.className"
            :style="{ width: segmentWidth(segment.value) }"
          />
        </div>
        <p class="context-total">
          {{ formatTokenCount(used) }}<template v-if="windowSize"> из {{ formatTokenCount(windowSize) }}</template>
          <template v-if="freeTokens !== undefined"> · свободно {{ formatTokenCount(freeTokens) }}</template>
        </p>
        <ul class="context-rows">
          <li v-for="segment in segments" :key="segment.key" class="context-row">
            <span class="context-row-label">
              <span class="context-dot" :class="segment.className" />
              {{ segment.label }}
            </span>
            <span class="context-row-value">{{ formatTokenCount(segment.value) }}</span>
          </li>
          <li v-if="modelName" class="context-row">
            <span class="context-row-label model-label">Модель</span>
            <span class="context-row-value model" v-tooltip="modelName">{{ modelName }}</span>
          </li>
        </ul>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.context-meter {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.context-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 3px 7px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-faint);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.context-chip:hover,
.context-chip[aria-expanded="true"] {
  background: var(--hover);
  color: var(--text-dim);
}

.context-chip:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

/* Числовая метрика всплывает над полосой при наведении и не меняет ширину
   чипа: раскладка статус-бара при ховере не сдвигается. Прижата к правому
   краю полосы: чип стоит у правой границы области сессии, и центрированная
   плашка вылезала бы за него и обрезалась overflow-ом. */
.context-metric {
  position: absolute;
  right: 0;
  bottom: calc(100% + 7px);
  z-index: 29;
  display: inline-flex;
  align-items: center;
  padding: 3px 7px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--glass-panel);
  box-shadow: var(--shadow);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  opacity: 0;
  transform: translateY(3px);
  transform-origin: bottom right;
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.context-chip:hover .context-metric,
.context-chip:focus-visible .context-metric {
  opacity: 1;
  transform: translateY(0);
}

/* При открытой плашке ее содержимое уже показывает метрику. */
.context-chip[aria-expanded="true"] .context-metric {
  opacity: 0;
}

.metric-used {
  color: var(--text-dim);
  font-weight: 600;
  letter-spacing: 0.01em;
}

.metric-sep {
  margin: 0 1px;
  color: var(--text-faint);
  opacity: 0.6;
}

.metric-window {
  color: var(--text-faint);
  letter-spacing: 0.01em;
}

.metric-percent {
  margin-left: 6px;
  padding: 2px 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
}

.context-mini-bar {
  display: inline-block;
  width: 56px;
  height: 6px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
  transition: background-color 0.2s ease;
}

.context-chip:hover .context-mini-bar,
.context-chip[aria-expanded="true"] .context-mini-bar {
  background: var(--border-strong);
}

.context-mini-fill {
  display: block;
  height: 100%;
  min-width: 3px;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.25s ease, background-color 0.25s ease;
}

.context-meter.high .context-mini-fill {
  background: var(--warning);
}

.context-meter.critical .context-mini-fill {
  background: var(--danger);
}

.context-popover {
  position: absolute;
  right: 0;
  bottom: calc(100% + 10px);
  z-index: 30;
  width: 264px;
  padding: 10px 12px 11px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--glass-panel);
  box-shadow: var(--shadow);
  color: var(--text);
  text-align: left;
  transform-origin: bottom right;
}

.context-pop-enter-active,
.context-pop-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.context-pop-enter-from,
.context-pop-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}

.popover-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 8px;
}

.popover-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-dim);
}

.popover-percent {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

.context-big-bar {
  display: flex;
  height: 8px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
}

.context-big-segment {
  height: 100%;
  transition: width 0.3s ease;
}

.seg-input {
  background: var(--accent);
}

.seg-cache-read {
  background: var(--accent);
  opacity: 0.62;
}

.seg-cache-create {
  background: var(--accent);
  opacity: 0.34;
}

.context-total {
  margin: 8px 0 9px;
  font-size: 12px;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}

.context-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.context-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
}

.context-row-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--text-dim);
}

.context-row-label.model-label {
  padding-left: 15px;
}

.context-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.context-row-value {
  color: var(--text);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.context-row-value.model {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-dim);
}

/* Узкая колонка и телефон: от индикатора остается мини-полоса 32px -
   видно заполнение и цвет порога, подробности открываются нажатием. */
@container (max-width: 540px) {
  .context-metric {
    display: none;
  }

  .context-chip {
    min-width: 44px;
    min-height: 42px;
    padding: 10px 6px;
  }

  .context-mini-bar {
    width: 32px;
    height: 6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  /* Плашка остается с плавной прозрачностью, но без сдвига и масштаба. */
  .context-pop-enter-from,
  .context-pop-leave-to {
    transform: none;
  }
}
</style>
