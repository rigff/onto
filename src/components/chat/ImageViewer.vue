<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";

import { useDiagramViewport } from "../../lib/composables/useDiagramViewport";

defineProps<{ src: string; alt?: string }>();
const emit = defineEmits<{ close: [] }>();

const {
  scale,
  dragging,
  transformStyle,
  zoomBy,
  resetView,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
} = useDiagramViewport();

function close(): void {
  emit("close");
}

/** Escape закрывает просмотр и не прерывает ход Claude. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  close();
}

onMounted(() => {
  resetView();
  window.addEventListener("keydown", onKeydown, true);
});

onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown, true));
</script>

<template>
  <Teleport to="body">
    <div class="viewer-backdrop" @click.self="close">
      <div class="viewer" role="dialog" aria-label="Изображение">
        <div class="viewer-bar">
          <span class="viewer-label">Изображение</span>
          <span class="viewer-spacer" />
          <button class="icon-button" title="Уменьшить" @click="zoomBy(1 / 1.25)">-</button>
          <span class="viewer-zoom">{{ Math.round(scale * 100) }}%</span>
          <button class="icon-button" title="Увеличить" @click="zoomBy(1.25)">+</button>
          <button class="bar-button" title="Сбросить масштаб" @click="resetView">Сброс</button>
          <button class="bar-button" title="Закрыть (Esc)" @click="close">Закрыть</button>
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
          <div class="viewer-content" :style="transformStyle">
            <!-- Центрируем по load: до загрузки картинки ее размер еще нулевой. -->
            <img
              class="viewer-image"
              :src="src"
              :alt="alt ?? 'Изображение'"
              draggable="false"
              @load="resetView"
            />
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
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

.viewer-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-high);
}

.viewer-label {
  font-size: 12px;
  color: var(--text-faint);
  padding-left: 2px;
}

.viewer-spacer {
  flex: 1;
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

.viewer-content {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.viewer-image {
  display: block;
  max-width: none;
  max-height: none;
  user-select: none;
}
</style>
