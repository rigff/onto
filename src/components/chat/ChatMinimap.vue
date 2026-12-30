<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import type { ChatTurnMarker } from "../../lib/modules/chat-minimap";
import { uiZoom } from "../../lib/modules/ui-zoom";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  markers: ChatTurnMarker[];
  scrollContainer: HTMLElement | null;
  /** Раскрывает скрытое окном сообщение, чтобы у якоря появился элемент. */
  revealAnchor?: (anchorId: string) => Promise<HTMLElement | null>;
}>();

const emit = defineEmits<{ navigate: [] }>();

// Как в референсе vivid-layer: справа столбик коротких горизонтальных
// штрихов; под курсором штрих растягивается до 36px, соседи в пределах
// lensRange подхватывают волну с косинусным затуханием.
const LENS_RANGE = 3;
const MIN_MARKER_WIDTH = 12;
const MAX_MARKER_WIDTH = 36;
const MAX_STEP = 12;
const MIN_STEP = 4;
const RAIL_PADDING = 8;

const navElement = ref<HTMLElement | null>(null);
const railElement = ref<HTMLElement | null>(null);
const availableHeight = ref(0);
const activeIndex = ref(0);
const hoverIndex = ref<number | null>(null);
let scrollTarget: HTMLElement | null = null;
let activeFrame = 0;
let resizeObserver: ResizeObserver | null = null;
// Найденные элементы-якоря кэшируются: на кадр прокрутки остаются только
// замеры позиций, без поиска по DOM.
let anchorElements: Array<HTMLElement | null> = [];

function anchorAt(index: number): HTMLElement | null {
  const cached = anchorElements[index];
  if (cached?.isConnected) return cached;
  const marker = props.markers[index];
  if (!marker) return null;
  const element = document.getElementById(marker.anchorId);
  if (element) anchorElements[index] = element;
  return element;
}

async function resolveAnchor(anchorId: string): Promise<HTMLElement | null> {
  const existing = document.getElementById(anchorId);
  if (existing) return existing;
  return props.revealAnchor ? props.revealAnchor(anchorId) : null;
}

/** Шаг строки сжимается, чтобы вся история влезла в высоту ленты. */
const markerStep = computed(() => {
  const count = props.markers.length;
  if (count === 0) return MAX_STEP;
  const budget = Math.max(0, availableHeight.value - RAIL_PADDING);
  return Math.max(MIN_STEP, Math.min(MAX_STEP, Math.floor(budget / count)));
});

const hoveredMarker = computed(() =>
  hoverIndex.value === null ? null : (props.markers[hoverIndex.value] ?? null),
);

/** Подпись маркера для скринридера: заметка о точке отката не только цветом. */
function markerLabel(marker: ChatTurnMarker): string {
  return marker.checkpoint ? `${marker.title} · есть точка отката` : marker.title;
}

const previewTop = computed(() => {
  const count = props.markers.length;
  if (hoverIndex.value === null || count === 0) return "0%";
  const percent = ((hoverIndex.value + 0.5) / count) * 100;
  return `clamp(34px, ${percent}%, calc(100% - 34px))`;
});

/** Ширина штриха: косинусная волна от наведенного маркера к соседям.
 *  Все штрихи одной длины в покое и выровнены по правому краю - рейка
 *  читается как ровный столбик, без точек-пуль слева. */
function markerWidth(index: number): number {
  if (hoverIndex.value === null) return MIN_MARKER_WIDTH;
  const distance = Math.abs(index - hoverIndex.value);
  if (distance >= LENS_RANGE) return MIN_MARKER_WIDTH;
  const factor = (1 + Math.cos((Math.PI * distance) / LENS_RANGE)) / 2;
  return Math.round(MIN_MARKER_WIDTH + (MAX_MARKER_WIDTH - MIN_MARKER_WIDTH) * factor);
}

function isInWave(index: number): boolean {
  return hoverIndex.value !== null && Math.abs(index - hoverIndex.value) < LENS_RANGE;
}

/** Маркер под курсором по высоте рейки: при сжатом шаге (4-12px) мишени
 *  кнопок перекрываются псевдоэлементом, поэтому строку выбираем по
 *  координате, а не по тому, какая из соседних кнопок поймала событие. */
function markerIndexAt(clientY: number): number {
  const rail = railElement.value;
  const count = props.markers.length;
  if (!rail || count === 0) return 0;
  const step = markerStep.value * uiZoom();
  const index = Math.floor((clientY - rail.getBoundingClientRect().top) / step);
  return Math.min(count - 1, Math.max(0, index));
}

function onRailPointerMove(event: MouseEvent): void {
  if (props.markers.length === 0) return;
  hoverIndex.value = markerIndexAt(event.clientY);
}

function onMarkerClick(event: MouseEvent, index: number): void {
  // Клавиатурный Enter/Space приходит без координат (detail 0): берем
  // индекс самой кнопки, указатель - по строке рейки под курсором.
  void jumpToMarker(event.detail === 0 ? index : markerIndexAt(event.clientY));
}

/** Один таб-стоп на рейку: в таб-порядке активный ход, даже если массив
 *  только что сократился и активный индекс еще не пересчитан. */
const tabbableIndex = computed(() =>
  Math.min(Math.max(0, activeIndex.value), Math.max(0, props.markers.length - 1)),
);

/** Стрелки, Home и End ведут фокус по штрихам с превью; Enter/Space - переход. */
function onMarkerKeydown(event: KeyboardEvent, index: number): void {
  const count = props.markers.length;
  if (count === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  let next = index;
  if (event.key === "ArrowDown" || event.key === "ArrowRight") next = Math.min(count - 1, index + 1);
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = Math.max(0, index - 1);
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = count - 1;
  else return;
  event.preventDefault();
  railElement.value?.querySelectorAll<HTMLElement>(".minimap-item")[next]?.focus();
}

async function jumpToMarker(index: number): Promise<void> {
  const marker = props.markers[index];
  const container = props.scrollContainer;
  if (!marker || !container) return;
  activeIndex.value = index;
  // Пользователь сам выбрал ход: лента не должна утягивать его обратно вниз.
  emit("navigate");
  const anchor = await resolveAnchor(marker.anchorId);
  if (!anchor || !container.isConnected) return;
  const top =
    (anchor.getBoundingClientRect().top - container.getBoundingClientRect().top) / uiZoom() +
    container.scrollTop -
    12;
  container.scrollTo({ top, behavior: "smooth" });
}

/** Активный маркер - последний ход, чей якорь поднялся выше трети экрана. */
function updateActiveMarker(): void {
  activeFrame = 0;
  const container = props.scrollContainer;
  if (!container || props.markers.length === 0) return;
  // У самого низа активен последний ход, даже если его якорь не дошел до верха.
  const atBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight < 48;
  if (atBottom) {
    activeIndex.value = props.markers.length - 1;
    return;
  }
  const threshold =
    container.getBoundingClientRect().top +
    Math.min(180, container.clientHeight * 0.35) * uiZoom();
  let active = 0;
  for (let index = 0; index < props.markers.length; index++) {
    const anchor = anchorAt(index);
    if (!anchor) continue;
    if (anchor.getBoundingClientRect().top <= threshold) active = index;
    else break;
  }
  activeIndex.value = active;
}

function scheduleActiveUpdate(): void {
  if (activeFrame !== 0) return;
  activeFrame = requestAnimationFrame(updateActiveMarker);
}

function bindScrollTarget(container: HTMLElement | null): void {
  scrollTarget?.removeEventListener("scroll", scheduleActiveUpdate);
  scrollTarget = container;
  scrollTarget?.addEventListener("scroll", scheduleActiveUpdate, { passive: true });
  scheduleActiveUpdate();
}

watch(() => props.scrollContainer, bindScrollTarget, { immediate: true });
watch(
  () => props.markers,
  () => {
    anchorElements = [];
    scheduleActiveUpdate();
  },
);

onMounted(() => {
  // Рейка тянется от верха ленты до зоны кнопки «вниз»; по этой высоте
  // и сжимается шаг маркеров.
  const element = navElement.value;
  if (!element) return;
  availableHeight.value = element.clientHeight;
  resizeObserver = new ResizeObserver(() => {
    availableHeight.value = element.clientHeight;
  });
  resizeObserver.observe(element);
});

onBeforeUnmount(() => {
  scrollTarget?.removeEventListener("scroll", scheduleActiveUpdate);
  resizeObserver?.disconnect();
  cancelAnimationFrame(activeFrame);
});
</script>

<template>
  <nav ref="navElement" class="chat-minimap" aria-label="Мини-карта чата">
    <div
      ref="railElement"
      class="minimap-rail"
      :style="{ '--step': `${markerStep}px` }"
      @mousemove="onRailPointerMove"
      @mouseleave="hoverIndex = null"
    >
      <button
        v-for="(marker, index) in markers"
        :key="marker.id"
        class="minimap-item"
        :class="{ current: index === activeIndex, wave: isInWave(index) }"
        :tabindex="index === tabbableIndex ? 0 : -1"
        :aria-label="markerLabel(marker)"
        :aria-current="index === activeIndex ? 'location' : undefined"
        @focus="hoverIndex = index"
        @blur="hoverIndex = null"
        @keydown="onMarkerKeydown($event, index)"
        @click="onMarkerClick($event, index)"
      >
        <span class="minimap-marker" :style="{ width: `${markerWidth(index)}px` }" />
      </button>
      <Transition name="preview-fade">
        <div v-if="hoveredMarker" class="minimap-preview" :style="{ top: previewTop }">
          <p class="preview-title">{{ hoveredMarker.title }}</p>
          <p class="preview-description">{{ hoveredMarker.description }}</p>
          <p v-if="hoveredMarker.checkpoint" class="preview-checkpoint">
            <Icon class="row-icon" name="undo" :size="11" />
            Есть точка отката: файлы можно вернуть до хода
          </p>
        </div>
      </Transition>
    </div>
  </nav>
</template>

<style scoped>
.chat-minimap {
  position: absolute;
  /* Колонка справа: под рейкой оставлено место под кнопку прокрутки вниз,
     чтобы она стояла под маркерами, а не отдельно. */
  top: 12px;
  right: 20px;
  bottom: 58px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  /* Выше липких шапок карточек (корень - 6): иначе они перекрывают
     превью хода при наведении на штрих мини-карты. */
  z-index: 8;
  pointer-events: none;
}

.minimap-rail {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  pointer-events: auto;
}

.minimap-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  width: 36px;
  height: var(--step, 12px);
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

/* Сжатая рейка дает шаг 4-12px: псевдоэлемент расширяет мишень до 16px
   по высоте, не сдвигая сами штрихи. */
.minimap-item::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 100%;
  min-height: 16px;
  transform: translateY(-50%);
}

.minimap-item:focus-visible {
  outline: 2px solid var(--accent-border);
  outline-offset: 1px;
}

.minimap-marker {
  display: block;
  height: 2px;
  border-radius: 999px;
  background: var(--text-faint);
  opacity: 0.6;
  transition: width 0.2s ease-out, background-color 0.2s ease-out, opacity 0.2s ease-out;
}

.minimap-item.wave .minimap-marker {
  background: var(--text-dim);
  opacity: 0.9;
}

.minimap-item.current .minimap-marker {
  background: var(--accent);
  opacity: 1;
}

.minimap-preview {
  position: absolute;
  right: calc(100% + 8px);
  width: 288px;
  padding: 8px 10px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow);
  transform: translateY(-50%);
  pointer-events: none;
  z-index: 6;
}

/* Превью проявляется у штрихов; вертикальное центрирование по штриху
   сохраняется в обоих состояниях перехода. */
.preview-fade-enter-active {
  transition:
    opacity 0.12s ease,
    transform 0.14s cubic-bezier(0.16, 1, 0.3, 1);
}

.preview-fade-leave-active {
  transition:
    opacity 0.1s ease,
    transform 0.12s ease-in;
}

.preview-fade-enter-from,
.preview-fade-leave-to {
  opacity: 0;
  transform: translateY(-50%) translateX(4px);
}

@media (prefers-reduced-motion: reduce) {
  .preview-fade-enter-from,
  .preview-fade-leave-to {
    transform: translateY(-50%);
  }
}

.preview-title {
  margin: 0 0 2px;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-description {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Подпись о точке отката - обычная серая мета, не действие: превью
   не кликабельно, поэтому акцентный цвет не должен обещать нажатие. */
.preview-checkpoint {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 4px 0 0;
  color: var(--text-faint);
  font-size: 11px;
  line-height: 1.4;
}
</style>
