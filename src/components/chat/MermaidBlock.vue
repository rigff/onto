<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useDiagramViewport } from "../../lib/composables/useDiagramViewport";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { useTheme } from "../../lib/composables/useTheme";
import { copyText } from "../../lib/modules/code-copy";
import { renderMermaidSvg } from "../../lib/modules/mermaid";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ source: string }>();

const { theme } = useTheme();
const svg = ref<string | null>(null);
const failed = ref(false);
const showSource = ref(false);
const viewerOpen = ref(false);
const viewerElement = ref<HTMLElement | null>(null);
useFocusTrap(viewerElement, {
  initialSelector: ".viewer-bar .bar-button:last-child",
  active: viewerOpen,
});
const sourceCopied = ref(false);
// Перенос длинных строк - переключатель отдельного блока, не глобальный.
const wrapLines = ref(false);

const sourceLines = computed(() => props.source.split("\n"));

async function copySource(): Promise<void> {
  if (!(await copyText(props.source))) return;
  sourceCopied.value = true;
  window.setTimeout(() => {
    sourceCopied.value = false;
  }, 1500);
}

const { scale, dragging, transformStyle, zoomBy, resetView, handleZoomKey, onWheel, onPointerDown, onPointerMove, onPointerUp } =
  useDiagramViewport();

async function renderDiagram(): Promise<void> {
  try {
    failed.value = false;
    svg.value = await renderMermaidSvg(props.source, theme.value);
  } catch (error) {
    failed.value = true;
    console.warn("[onto] mermaid не отрисовался:", error);
  }
}

watch([() => props.source, theme], () => {
  void renderDiagram();
}, { immediate: true });

/** Лайтбокс: диаграмма на весь экран с зумом и перемещением. */
function openViewer(): void {
  viewerOpen.value = true;
  resetView();
}

function closeViewer(): void {
  viewerOpen.value = false;
}

/** Escape закрывает просмотрщик, + / - / 0 меняют масштаб; ход Claude не прерывается. */
function onKeydown(event: KeyboardEvent): void {
  if (!viewerOpen.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeViewer();
    return;
  }
  if (handleZoomKey(event)) event.preventDefault();
}

// Слушатель клавиш просмотрщика вешается только на время его открытия.
let keydownBound = false;
function bindKeydown(active: boolean): void {
  if (active === keydownBound) return;
  keydownBound = active;
  if (active) window.addEventListener("keydown", onKeydown, true);
  else window.removeEventListener("keydown", onKeydown, true);
}
watch(viewerOpen, bindKeydown, { immediate: true });
onBeforeUnmount(() => bindKeydown(false));
</script>

<template>
  <div class="mermaid-block">
    <div v-if="failed" class="mermaid-error">Не удалось отрисовать диаграмму</div>
    <!-- Исходник: полноценный блок кода с номерами строк. -->
    <div v-if="showSource || failed" class="mermaid-source-block">
      <div class="code-lines" :class="{ wrap: wrapLines }">
        <div v-for="(line, index) in sourceLines" :key="index" class="code-line">
          <span class="line-number">{{ index + 1 }}</span>
          <span class="line-text">{{ line }}</span>
        </div>
      </div>
    </div>
    <button v-else class="diagram" v-tooltip="'Открыть диаграмму: зум и перемещение'" @click="openViewer">
      <span class="diagram-graph" v-html="svg" />
    </button>
    <div class="actions">
      <button
        v-if="showSource || failed"
        class="action"
        :class="{ active: sourceCopied }"
        v-tooltip="sourceCopied ? 'Скопировано' : 'Копировать код'"
        @click="copySource"
      >
        <Icon :name="sourceCopied ? 'check' : 'copy'" :size="14" />
      </button>
      <button
        v-if="showSource || failed"
        class="action"
        :class="{ active: wrapLines }"
        v-tooltip="wrapLines ? 'Отключить перенос строк' : 'Переносить длинные строки'"
        @click="wrapLines = !wrapLines"
      >
        <Icon name="wrap" :size="14" />
      </button>
      <button
        class="action"
        :class="{ active: showSource }"
        v-tooltip="showSource ? 'Показать диаграмму' : 'Показать код'"
        @click="showSource = !showSource"
      >
        <Icon name="code" :size="14" />
      </button>
      <button
        v-if="!showSource && !failed"
        class="action"
        v-tooltip="'Открыть во весь экран'"
        @click="openViewer"
      >
        <Icon name="expand" :size="14" />
      </button>
    </div>

    <Teleport to="body">
      <Transition name="overlay-dialog">
        <div v-if="viewerOpen" class="viewer-backdrop" @click.self="closeViewer">
          <div ref="viewerElement" class="viewer" role="dialog" aria-modal="true" aria-label="Диаграмма">
            <div class="viewer-bar">
              <span class="mermaid-label">Диаграмма</span>
              <span class="mermaid-spacer" />
              <button class="icon-button" v-tooltip="'Уменьшить (-)'" @click="zoomBy(1 / 1.25)">-</button>
              <span class="viewer-zoom">{{ Math.round(scale * 100) }}%</span>
              <button class="icon-button" v-tooltip="'Увеличить (+)'" @click="zoomBy(1.25)">+</button>
              <button class="bar-button" v-tooltip="'Сбросить масштаб (0)'" @click="resetView">Сброс</button>
              <button class="bar-button" v-tooltip="'Закрыть (Esc)'" @click="closeViewer">Закрыть</button>
            </div>
            <div
              ref="viewportElement"
              class="viewer-viewport"
              :class="{ dragging }"
              @wheel="onWheel"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
              @dragstart.prevent
            >
              <div class="viewer-content" :style="transformStyle" v-html="svg" />
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.mermaid-block {
  position: relative;
  margin: 0.5em 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}

/* Диаграмма инлайн: во всю ширину карточки, авто-масштаб по высоте. */
.diagram {
  display: block;
  width: 100%;
  padding: 14px 16px;
  background: transparent;
  border: none;
  cursor: zoom-in;
}

.diagram:hover {
  background: var(--hover);
}

.diagram-graph {
  display: flex;
  justify-content: center;
  width: 100%;
}

.diagram-graph :deep(svg) {
  max-width: 100%;
  max-height: 360px;
  width: auto;
  height: auto;
}

.actions {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-high);
  opacity: 0.85;
}

.mermaid-block:hover .actions,
.actions:focus-within {
  opacity: 1;
}

.action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
}

.action:hover {
  background: var(--hover);
  color: var(--text);
}

.action.active {
  background: var(--accent-soft);
  color: var(--accent);
}

/* Блок кода mermaid: номера строк липнут к левому краю при прокрутке. */
.mermaid-source-block {
  background: var(--code-bg);
  max-height: 320px;
  overflow: auto;
}

.code-lines {
  display: inline-block;
  min-width: 100%;
  padding: 10px 0;
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.5;
}

.code-line {
  display: flex;
  align-items: flex-start;
}

.line-number {
  position: sticky;
  left: 0;
  flex: 0 0 auto;
  min-width: 2.6em;
  padding: 0 10px 0 12px;
  text-align: right;
  color: var(--text-faint);
  background: var(--code-bg);
  user-select: none;
  font-variant-numeric: tabular-nums;
}

.line-text {
  flex: 1 0 auto;
  padding-right: 12px;
  white-space: pre;
  color: var(--text);
}

/* Перенос: длинная логическая строка ломается, но номер у нее один -
   продолжения висят под текстом той же строки. */
.code-lines.wrap {
  display: block;
  min-width: 0;
}

.code-lines.wrap .line-text {
  flex: 1 1 auto;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mermaid-error {
  padding: 8px 12px 0;
  color: var(--danger);
  font-size: 12px;
}

.mermaid-label {
  font-size: 12px;
  color: var(--text-faint);
  padding-left: 2px;
}

.mermaid-spacer {
  flex: 1;
}

.viewer-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-high);
}

.bar-button {
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.bar-button:hover {
  background: var(--hover);
  border-color: var(--border);
  color: var(--text);
}

.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 5px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.icon-button:hover {
  background: var(--hover);
  border-color: var(--border);
  color: var(--text);
}

.viewer-zoom {
  min-width: 44px;
  text-align: center;
  font-size: 12px;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}

.viewer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 300;
  background: var(--backdrop);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.viewer {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-width: 1400px;
  overflow: hidden;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
}

.viewer-viewport {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  background: var(--bg-solid);
}

.viewer-viewport.dragging {
  cursor: grabbing;
}

/* Подписи диаграммы выделяются текстом, фон - панорамирование. */
.viewer-content :deep(text),
.viewer-content :deep(tspan),
.viewer-content :deep(foreignObject) {
  cursor: text;
}

.viewer-content {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.viewer-content :deep(svg) {
  display: block;
  max-width: none !important;
}

@media (max-width: 720px) {
  .actions {
    top: 4px;
    right: 4px;
    gap: 4px;
  }

  .action {
    width: 32px;
    height: 32px;
  }

  .mermaid-label {
    display: none;
  }

  .viewer-bar {
    padding: 6px 8px;
    gap: 4px;
  }

  .bar-button {
    min-height: 42px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .icon-button {
    min-width: 42px;
    height: 42px;
    font-size: 16px;
  }
}
</style>
