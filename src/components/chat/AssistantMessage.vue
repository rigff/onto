<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";

import { enhanceCodeBlocks } from "../../lib/modules/code-copy";
import { renderMarkdown, renderMarkdownFresh, renderStreamingMarkdownBlocks } from "../../lib/modules/markdown-render";
import { splitMermaidFences } from "../../lib/modules/mermaid";
import { showTurnCost } from "../../lib/modules/status-bar-settings";
import { formatClock, formatDuration } from "../../lib/modules/timestamps";
import type { MessageFileEntry } from "../../lib/modules/message-files";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ImageViewer from "./ImageViewer.vue";
import MermaidBlock from "./MermaidBlock.vue";
import MessageFileList from "./MessageFileList.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ message: DisplayMessage; files?: MessageFileEntry[]; retryable?: boolean }>();
defineEmits<{ retry: [] }>();
const contentElement = useTemplateRef<HTMLDivElement>("contentElement");
const openedImage = ref<string | null>(null);
const openedGallery = ref<string[]>([]);

/** Подпись под ответом: время, длительность хода и (по настройке) цена. */
const metaLabel = computed(() => {
  if (props.message.streaming) return "";
  const parts: string[] = [];
  if (props.message.timestampMs) parts.push(formatClock(props.message.timestampMs));
  if (props.message.durationMs !== undefined) parts.push(formatDuration(props.message.durationMs));
  if (showTurnCost.value && props.message.costUsd !== undefined) {
    parts.push(`$${props.message.costUsd.toFixed(2)}`);
  }
  return parts.join(" · ");
});
// Во время стрима текст для markdown обновляется с троттлингом: полный
// разбор и санитайз на каждую дельту съедают CPU и тормозят ленту.
const STREAM_RENDER_INTERVAL_MS = 100;
const renderedText = ref(props.message.text);
let renderTimer: number | undefined;

function updateRenderedText(): void {
  renderedText.value = props.message.text;
}

function clearRenderTimer(): void {
  if (renderTimer === undefined) return;
  window.clearTimeout(renderTimer);
  renderTimer = undefined;
}

watch(
  () => props.message.text,
  () => {
    if (!props.message.streaming) {
      clearRenderTimer();
      updateRenderedText();
      return;
    }
    if (renderTimer !== undefined) return;
    renderTimer = window.setTimeout(() => {
      renderTimer = undefined;
      updateRenderedText();
    }, STREAM_RENDER_INTERVAL_MS);
  },
);

watch(
  () => props.message.streaming,
  (streaming) => {
    if (streaming) return;
    clearRenderTimer();
    updateRenderedText();
  },
);

onBeforeUnmount(clearRenderTimer);

interface RenderSegment {
  key: number;
  kind: "markdown" | "mermaid";
  html?: string;
  source?: string;
}

/**
 * Сообщение режется на markdown-куски и блоки ```mermaid```, которые
 * рисует отдельный компонент. Пока идет стриминг (блок может быть не
 * дописан), сообщение рендерится markdown-блоками: закрытые блоки берутся
 * из кэша, пересчитывается только недописанный хвост.
 */
const segments = computed<RenderSegment[]>(() => {
  const result: RenderSegment[] = [];
  const cacheable = !props.message.streaming && !props.message.isError;
  const pushMarkdown = (text: string): void => {
    const html = cacheable ? renderMarkdown(text) : renderMarkdownFresh(text);
    if (html.trim().length > 0) result.push({ key: result.length, kind: "markdown", html });
  };
  if (props.message.streaming && !props.message.isError) {
    if (renderedText.value.trim().length > 0) {
      for (const block of renderStreamingMarkdownBlocks(renderedText.value)) {
        result.push({ key: block.key, kind: "markdown", html: block.html });
      }
    }
    return result;
  }
  if (props.message.isError) {
    if (renderedText.value.trim().length > 0) pushMarkdown(renderedText.value);
    return result;
  }
  for (const part of splitMermaidFences(renderedText.value)) {
    if (part.kind === "markdown") {
      pushMarkdown(part.text);
    } else {
      result.push({ key: result.length, kind: "mermaid", source: part.text });
    }
  }
  return result;
});

/** Клик по картинке в markdown открывает ее на весь экран, как диаграмму;
 *  все картинки ответа становятся галереей для стрелок в просмотрщике. */
function onContentClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLImageElement)) return;
  const source = target.currentSrc || target.src;
  if (!source) return;
  const sources = Array.from(contentElement.value?.querySelectorAll<HTMLImageElement>("img") ?? [])
    .map((image) => image.currentSrc || image.src)
    .filter((item) => item.length > 0);
  openedGallery.value = sources.includes(source) ? sources : [source];
  openedImage.value = source;
}

/** После каждой отрисовки добавляем кнопки "копировать" к блокам кода. */
function attachCopyButtons(): void {
  const element = contentElement.value;
  if (element) enhanceCodeBlocks(element);
}

watch(segments, attachCopyButtons, { flush: "post" });
onMounted(attachCopyButtons);
</script>

<template>
  <div class="assistant-message" :class="{ error: message.isError, streaming: message.streaming }">
    <Icon v-if="message.isError" class="error-icon" name="alert" :size="16" />
    <div class="body">
      <div ref="contentElement" class="content" @click="onContentClick">
        <template v-for="segment in segments" :key="segment.key">
          <div v-if="segment.kind === 'markdown'" v-html="segment.html" />
          <MermaidBlock v-else :source="segment.source ?? ''" />
        </template>
      </div>
      <span v-if="message.streaming" class="cursor" />
      <span v-if="metaLabel" class="message-time">{{ metaLabel }}</span>
      <MessageFileList v-if="files && files.length > 0" :files="files" :message-id="message.id" />
    </div>
    <button
      v-if="message.isError && retryable"
      class="retry"
      v-tooltip="'Отправить последнюю реплику еще раз'"
      @click="$emit('retry')"
    >
      <Icon class="row-icon" name="refresh" :size="12" />
      <span>Повторить</span>
    </button>
    <ImageViewer :src="openedImage" :gallery="openedGallery" @close="openedImage = null" />
  </div>
</template>

<style scoped>
.assistant-message {
  max-width: 100%;
}

.body {
  flex: 1;
  min-width: 0;
}

.message-time {
  display: block;
  margin-top: 2px;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.assistant-message.error .message-time {
  color: var(--text-faint);
}

/* Ошибка (в т.ч. "API Error" из транскрипта): спокойная подложка и тонкая
   красная рамка, красный остается у иконки, текст читается обычным цветом. */
.assistant-message.error {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 14px;
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 28%, transparent);
  border-radius: var(--radius);
}

.assistant-message.error .content {
  color: var(--text);
  font-size: 13px;
}

.error-icon {
  color: var(--danger);
  margin-top: 2px;
}

/* Повтор реплики после ошибки API: кнопка справа от текста баннера. */
.retry {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  align-self: center;
  padding: 5px 10px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
  font-size: 12px;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.retry:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.retry:active {
  transform: scale(0.95);
}

.content {
  line-height: 1.55;
  word-break: break-word;
}

/* Картинки в markdown: клик открывает просмотр на весь экран. */
.content :deep(img) {
  max-width: 100%;
  height: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  cursor: zoom-in;
}

.content :deep(pre) {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  overflow-x: auto;
  font-family: var(--mono);
  font-size: 13px;
  color: var(--text);
}

.content :deep(code) {
  font-family: var(--mono);
  font-size: 13px;
  background: var(--code-bg);
  padding: 1px 5px;
  border-radius: 4px;
}

.content :deep(pre code) {
  background: transparent;
  color: inherit;
  padding: 0;
}

.content :deep(p) {
  margin: 0.4em 0;
}

.content :deep(ul),
.content :deep(ol) {
  margin: 0.4em 0;
  padding-left: 1.5em;
}

.content :deep(a) {
  color: var(--accent);
}

.content :deep(h1),
.content :deep(h2),
.content :deep(h3),
.content :deep(h4) {
  margin: 0.6em 0 0.3em;
}

.content :deep(blockquote) {
  margin: 0.5em 0;
  padding-left: 10px;
  border-left: 2px solid var(--accent);
  color: var(--text-dim);
}

/* Таблицы markdown: рамка со скруглением, шапка с подложкой, зебра строк. */
.content :deep(table) {
  width: 100%;
  margin: 0.6em 0;
  border-collapse: separate;
  border-spacing: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  font-size: 13px;
}

.content :deep(thead th) {
  background: var(--surface-high);
  color: var(--text);
  font-weight: 600;
  text-align: left;
}

.content :deep(th),
.content :deep(td) {
  padding: 6px 10px;
  vertical-align: top;
  border-bottom: 1px solid var(--border);
  border-right: 1px solid var(--border);
}

.content :deep(th:last-child),
.content :deep(td:last-child) {
  border-right: none;
}

.content :deep(tbody tr:last-child td) {
  border-bottom: none;
}

.content :deep(tbody tr:nth-child(even)) {
  background: var(--strip);
}

.content :deep(tbody tr:hover) {
  background: var(--hover);
}

.cursor {
  display: inline-block;
  width: 8px;
  height: 15px;
  margin-left: 2px;
  background: var(--accent);
  vertical-align: text-bottom;
  animation: blink 1.2s ease-in-out infinite;
}

@keyframes blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.15;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cursor {
    animation: none;
    opacity: 0.7;
  }
}

@media (max-width: 720px) {
  .message-time {
    font-size: 12px;
  }

  .assistant-message.error .content {
    font-size: 14px;
  }

  .retry {
    min-height: 42px;
    padding: 8px 14px;
    font-size: 14px;
  }

  .content :deep(pre),
  .content :deep(code),
  .content :deep(table) {
    font-size: 14px;
  }

  /* Широкие таблицы markdown листаются по горизонтали, не ломая ленту. */
  .content :deep(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
  }
}
</style>
