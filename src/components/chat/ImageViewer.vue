<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useDiagramViewport } from "../../lib/composables/useDiagramViewport";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { vTooltip } from "../../lib/modules/tooltip-directive";

// Компонент живет постоянно, а показом управляет src: так у просмотрщика
// есть и появление, и полноценное исчезновение, а не мгновенное удаление.
// gallery - все картинки группы (вложения, картинки сообщения): стрелки и
// клавиши листают их без закрытия просмотра.
const props = defineProps<{ src: string | null; gallery?: string[]; alt?: string }>();
const emit = defineEmits<{ close: [] }>();
const shown = computed(() => props.src !== null);
const viewerElement = ref<HTMLElement | null>(null);
useFocusTrap(viewerElement, {
  initialSelector: ".viewer-bar .bar-button:last-child",
  active: shown,
});

const images = computed(() => {
  if (props.gallery && props.gallery.length > 0) return props.gallery;
  return props.src ? [props.src] : [];
});
const isGallery = computed(() => images.value.length > 1);
const activeIndex = ref(0);
const currentSrc = computed(() => images.value[activeIndex.value] ?? props.src ?? "");

function stepImage(direction: 1 | -1): void {
  const total = images.value.length;
  if (total < 2) return;
  activeIndex.value = (activeIndex.value + direction + total) % total;
  resetView();
}

const {
  scale,
  dragging,
  transformStyle,
  zoomBy,
  resetView,
  handleZoomKey,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
} = useDiagramViewport();

function close(): void {
  emit("close");
}

/** Escape закрывает просмотр, + / - / 0 меняют масштаб, стрелки листают
 *  галерею; ход Claude при этом не прерывается. */
function onKeydown(event: KeyboardEvent): void {
  if (!shown.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    close();
    return;
  }
  if (
    isGallery.value &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    (event.code === "ArrowLeft" || event.code === "ArrowRight")
  ) {
    event.preventDefault();
    stepImage(event.code === "ArrowRight" ? 1 : -1);
    return;
  }
  if (handleZoomKey(event)) event.preventDefault();
}

// Компонент живет у каждого сообщения с картинкой, поэтому общий слушатель
// клавиш вешается только пока просмотр открыт.
let keydownBound = false;
function bindKeydown(active: boolean): void {
  if (active === keydownBound) return;
  keydownBound = active;
  if (active) window.addEventListener("keydown", onKeydown, true);
  else window.removeEventListener("keydown", onKeydown, true);
}

watch(
  () => props.src,
  (source) => {
    if (!source) return;
    const index = images.value.indexOf(source);
    activeIndex.value = index >= 0 ? index : 0;
    resetView();
  },
);
watch(shown, bindKeydown, { immediate: true });
onBeforeUnmount(() => bindKeydown(false));
</script>

<template>
  <Teleport to="body">
    <Transition name="overlay-dialog">
      <div v-if="src" class="viewer-backdrop" @click.self="close">
        <div ref="viewerElement" class="viewer" role="dialog" aria-modal="true" aria-label="Изображение">
          <div class="viewer-bar">
            <span class="viewer-label">Изображение</span>
            <span v-if="isGallery" class="viewer-counter">{{ activeIndex + 1 }} из {{ images.length }}</span>
            <span class="viewer-spacer" />
            <button class="icon-button" v-tooltip="'Уменьшить (-)'" @click="zoomBy(1 / 1.25)">-</button>
            <span class="viewer-zoom">{{ Math.round(scale * 100) }}%</span>
            <button class="icon-button" v-tooltip="'Увеличить (+)'" @click="zoomBy(1.25)">+</button>
            <button class="bar-button" v-tooltip="'Сбросить масштаб (0)'" @click="resetView">Сброс</button>
            <button class="bar-button" v-tooltip="'Закрыть (Esc)'" @click="close">Закрыть</button>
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
            <button
              v-if="isGallery"
              class="viewer-nav prev"
              v-tooltip="'Предыдущее изображение (←)'"
              aria-label="Предыдущее изображение"
              @pointerdown.stop
              @click="stepImage(-1)"
            >
              <span aria-hidden="true">‹</span>
            </button>
            <button
              v-if="isGallery"
              class="viewer-nav next"
              v-tooltip="'Следующее изображение (→)'"
              aria-label="Следующее изображение"
              @pointerdown.stop
              @click="stepImage(1)"
            >
              <span aria-hidden="true">›</span>
            </button>
            <div class="viewer-content" :style="transformStyle">
              <!-- Центрируем по load: до загрузки картинки ее размер еще нулевой. -->
              <img
                class="viewer-image"
                :src="currentSrc"
                :alt="alt ?? 'Изображение'"
                draggable="false"
                @load="resetView"
              />
            </div>
          </div>
        </div>
      </div>
    </Transition>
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

.viewer-counter {
  margin-left: 2px;
  font-size: 12px;
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.viewer-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0 0 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--glass-panel);
  box-shadow: var(--shadow);
  color: var(--text-dim);
  font-size: 22px;
  line-height: 1;
}

.viewer-nav:hover {
  color: var(--text);
  background: var(--hover);
}

.viewer-nav.prev {
  left: 12px;
}

.viewer-nav.next {
  right: 12px;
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

@media (max-width: 720px) {
  .viewer-label {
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

  .viewer-nav {
    width: 42px;
    height: 42px;
  }
}
</style>
