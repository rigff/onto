<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";

import { searchPaths } from "../../lib/api/sessions";
import { useImageAttachments } from "../../lib/composables/useImageAttachments";
import { compactViewport } from "../../lib/composables/useSidebarVisibility";
import { useVoiceInput, voiceCaptureAvailable } from "../../lib/composables/useVoiceInput";
import { interrupt, sendMessage } from "../../lib/modules/session-manager";
import { matchSlashCommands, type CommandSuggestion } from "../../lib/modules/slash-commands";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import VoiceOrb from "./VoiceOrb.vue";

const props = defineProps<{ tab: SessionTab }>();

const text = ref("");
const input = useTemplateRef<HTMLTextAreaElement>("input");
const suggestionsElement = useTemplateRef<HTMLElement>("suggestions");
// Кусок текста до и после каретки на момент старта записи: транскрипт
// вставляется между ними и не затирает уже набранное сообщение.
let recordingPrefix = "";
let recordingSuffix = "";
let recordingInsertedLength = 0;
// Деструктуризация нужна, чтобы ref-ы разворачивались прямо в шаблоне.
const {
  recording,
  preparing,
  transcript,
  errorMessage,
  level: voiceLevel,
  start: startVoice,
  stop: stopVoice,
} = useVoiceInput();

/** Громкость визуализатор читает сам в своем кадре: без реактивного
 *  обновления и перерисовки композера 60 раз в секунду. */
function readVoiceLevel(): number {
  return voiceLevel.current;
}
/** Подсказка микрофона: по HTTP в локальной сети запись недоступна. */
const micTitle = computed(() =>
  voiceCaptureAvailable
    ? recording.value
      ? "Остановить запись (Ctrl+Shift+Space)"
      : "Записать голосовое сообщение (Ctrl+Shift+Space)"
    : "Голосовой ввод доступен только по HTTPS (или на localhost)",
);
/** На телефоне длинная подсказка не влезает в поле: оставляем короткую. */
const placeholder = computed(() =>
  compactViewport.value
    ? "Сообщение для Claude..."
    : "Сообщение для Claude... (Enter - отправить, Shift+Enter - новая строка, @ - файлы, / - команды)",
);
const {
  attachments,
  addFromDialog,
  addFromClipboard,
  remove: removeAttachment,
  clear: clearAttachments,
} = useImageAttachments();

// Подсказки: слеш-команды и @-пути файлов; выбор и закрытие общие.
const suggestionIndex = ref(0);
const suggestionsDismissed = ref(false);
const slashSuggestions = computed<CommandSuggestion[]>(() =>
  recording.value || suggestionsDismissed.value ? [] : matchSlashCommands(text.value),
);
const slashVisible = computed(() => slashSuggestions.value.length > 0);
const fileSuggestions = ref<string[]>([]);
const fileVisible = computed(
  () =>
    !recording.value &&
    !suggestionsDismissed.value &&
    !slashVisible.value &&
    fileSuggestions.value.length > 0,
);
const hasSuggestions = computed(() => slashVisible.value || fileVisible.value);
/** Ввод начинается с "!": это shell-команда, а не сообщение модели. */
const shellMode = computed(() => text.value.trim().startsWith("!"));
const mentionQuery = computed(() => {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text.value);
  return match ? (match[1] ?? "") : null;
});

watch(text, () => {
  suggestionIndex.value = 0;
  suggestionsDismissed.value = false;
});

// Активная подсказка может уйти за видимую часть списка: догоняем прокруткой.
watch(suggestionIndex, async () => {
  await nextTick();
  suggestionsElement.value
    ?.querySelector<HTMLElement>(".suggestion.active")
    ?.scrollIntoView({ block: "nearest" });
});

// @-путь: обходим каталог сессии с небольшой задержкой, чтобы набор текста
// не запускал обход файлов на каждое нажатие; устаревшие ответы отбрасываем.
const MENTION_DEBOUNCE_MS = 180;
let mentionRequestId = 0;
let mentionTimer: number | undefined;

async function loadFileSuggestions(query: string, requestId: number): Promise<void> {
  try {
    const paths = await searchPaths(props.tab.cwd, query);
    if (requestId === mentionRequestId) fileSuggestions.value = paths;
  } catch {
    if (requestId === mentionRequestId) fileSuggestions.value = [];
  }
}

watch(mentionQuery, (query) => {
  window.clearTimeout(mentionTimer);
  mentionTimer = undefined;
  const requestId = ++mentionRequestId;
  if (query === null) {
    fileSuggestions.value = [];
    return;
  }
  mentionTimer = window.setTimeout(() => void loadFileSuggestions(query, requestId), MENTION_DEBOUNCE_MS);
});

// Пока идет запись, живой транскрипт подставляется в позицию каретки.
watch(
  transcript,
  (value) => {
    if (!recording.value) return;
    recordingInsertedLength = value.length;
    text.value = recordingPrefix + value + recordingSuffix;
  },
  { flush: "sync" },
);

async function send(): Promise<void> {
  const message = text.value.trim();
  // Одинокий "!" - только вход в shell-режим, команды еще нет.
  if (message === "!") return;
  const images = attachments.value.map((item) => item.dataUrl);
  if (!message && images.length === 0) return;
  // Отправка завершает диктовку: иначе распознавание продолжит дописывать
  // старый транскрипт в уже очищенное поле.
  if (recording.value) await stopVoice();
  text.value = "";
  clearAttachments();
  await sendMessage(props.tab.id, message, images);
}

function onKeydown(event: KeyboardEvent): void {
  // Режим разрешений переключается глобально по Ctrl+Shift+M (App.vue):
  // Shift+Tab здесь оставлен браузеру как обычный переход фокуса назад.
  if (hasSuggestions.value && handleSuggestionKey(event)) {
    return;
  }
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void send();
  }
}

/** Стрелки выбирают подсказку, Tab/Enter подставляют, Escape прячет. */
function handleSuggestionKey(event: KeyboardEvent): boolean {
  const count = slashVisible.value ? slashSuggestions.value.length : fileSuggestions.value.length;
  if (event.key === "ArrowDown") {
    suggestionIndex.value = (suggestionIndex.value + 1) % count;
    event.preventDefault();
    return true;
  }
  if (event.key === "ArrowUp") {
    suggestionIndex.value = (suggestionIndex.value + count - 1) % count;
    event.preventDefault();
    return true;
  }
  if (event.key === "Tab" || event.key === "Enter") {
    applySuggestionAt(suggestionIndex.value % count);
    event.preventDefault();
    return true;
  }
  if (event.key === "Escape") {
    // Съедаем Escape, чтобы он закрыл подсказки, а не прервал ход.
    event.preventDefault();
    suggestionsDismissed.value = true;
    return true;
  }
  return false;
}

function applySuggestionAt(index: number): void {
  if (slashVisible.value) {
    const choice = slashSuggestions.value[index % slashSuggestions.value.length];
    if (choice) applySlashSuggestion(choice.name);
    return;
  }
  const path = fileSuggestions.value[index % fileSuggestions.value.length];
  if (path) applyFileSuggestion(path);
}

function applySlashSuggestion(command: string): void {
  text.value = `${command} `;
  suggestionIndex.value = 0;
}

/** Подставляет @-путь; каталог не закрываем, чтобы можно было продолжить путь. */
function applyFileSuggestion(path: string): void {
  const suffix = path.endsWith("/") ? "" : " ";
  text.value = text.value.replace(/@([^\s@]*)$/, `@${path}${suffix}`);
  fileSuggestions.value = [];
  suggestionIndex.value = 0;
}

async function toggleRecording(): Promise<void> {
  if (recording.value) {
    await stopVoice();
    await restoreCaretAfterRecording();
    return;
  }
  // Запоминаем каретку: распознанный текст допишется именно в это место.
  const caret = input.value?.selectionStart ?? text.value.length;
  recordingPrefix = text.value.slice(0, caret);
  recordingSuffix = text.value.slice(caret);
  recordingInsertedLength = 0;
  await startVoice(() => {
    // Итоговый текст уже в поле; пользователь правит и отправляет.
  });
}

/** Ctrl+Shift+Space запускает и останавливает запись голоса. */
function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey && event.shiftKey && event.code === "Space") {
    event.preventDefault();
    void toggleRecording();
  }
}

const COMPOSER_HEIGHT_KEY = "onto.composer-height";
const MIN_COMPOSER_HEIGHT = 56;

// Ручка ресайза стоит в правом верхнем углу поля: тянем вверх - поле растет
// вверх, низ остается на месте (композер прижат к низу окна).
const resizingComposer = ref(false);
let resizeStartY = 0;
let resizeStartHeight = 0;
let resizeClientY = 0;
let resizeFrame = 0;
let resizeMaxHeight = Number.POSITIVE_INFINITY;

/** Высота применяется раз в кадр: перетаскивание не должно перекладывать
 *  ленту сообщений на каждый pointermove. */
function applyComposerResize(): void {
  resizeFrame = 0;
  const element = input.value;
  if (!element) return;
  const zoom = Number(document.documentElement.style.getPropertyValue("zoom")) || 1;
  const delta = (resizeStartY - resizeClientY) / zoom;
  const next = Math.round(resizeStartHeight + delta);
  element.style.height = `${Math.min(resizeMaxHeight, Math.max(MIN_COMPOSER_HEIGHT, next))}px`;
}

function onComposerResizeMove(event: PointerEvent): void {
  resizeClientY = event.clientY;
  if (resizeFrame !== 0) return;
  resizeFrame = requestAnimationFrame(applyComposerResize);
}

function stopComposerResize(): void {
  if (!resizingComposer.value) return;
  resizingComposer.value = false;
  if (resizeFrame !== 0) {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
    applyComposerResize();
  }
  window.removeEventListener("pointermove", onComposerResizeMove);
  window.removeEventListener("pointerup", stopComposerResize);
  window.removeEventListener("pointercancel", stopComposerResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
  rememberComposerHeight();
}

function startComposerResize(event: PointerEvent): void {
  const element = input.value;
  if (!element) return;
  resizingComposer.value = true;
  resizeStartY = event.clientY;
  resizeStartHeight = element.offsetHeight;
  // Верхнюю границу задает CSS max-height (50vh): читаем ее один раз на старте.
  const cssMax = Number.parseFloat(getComputedStyle(element).maxHeight);
  resizeMaxHeight = Number.isFinite(cssMax) ? cssMax : Number.POSITIVE_INFINITY;
  window.addEventListener("pointermove", onComposerResizeMove);
  window.addEventListener("pointerup", stopComposerResize);
  window.addEventListener("pointercancel", stopComposerResize);
  document.body.style.cursor = "ns-resize";
  document.body.style.userSelect = "none";
}

// Высоту запоминаем между запусками, чтобы длинные сообщения писались в
// привычно большом поле.
let composerResizeObserver: ResizeObserver | null = null;

function restoreComposerHeight(): void {
  const element = input.value;
  if (!element) return;
  const stored = Number(localStorage.getItem(COMPOSER_HEIGHT_KEY));
  if (Number.isFinite(stored) && stored >= MIN_COMPOSER_HEIGHT) {
    element.style.height = `${stored}px`;
  }
}

function rememberComposerHeight(): void {
  const element = input.value;
  if (!element) return;
  try {
    localStorage.setItem(COMPOSER_HEIGHT_KEY, String(element.offsetHeight));
  } catch {
    // Переполнение хранилища не критично: высота проживет до перезапуска.
  }
}

/** Наблюдатель тоже срабатывает на каждом шаге перетаскивания: в это время
 *  высоту сохранит stopComposerResize, лишние записи в localStorage не нужны. */
function onComposerResized(): void {
  if (resizingComposer.value) return;
  rememberComposerHeight();
}

onMounted(() => {
  window.addEventListener("keydown", onGlobalKeydown);
  restoreComposerHeight();
  const element = input.value;
  if (element) {
    composerResizeObserver = new ResizeObserver(onComposerResized);
    composerResizeObserver.observe(element);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
  window.clearTimeout(mentionTimer);
  composerResizeObserver?.disconnect();
  composerResizeObserver = null;
});

/** Возвращает фокус и каретку сразу после вставленного транскрипта. */
async function restoreCaretAfterRecording(): Promise<void> {
  await nextTick();
  const element = input.value;
  if (!element) return;
  const caret = recordingPrefix.length + recordingInsertedLength;
  element.focus();
  element.setSelectionRange(caret, caret);
}
</script>

<template>
  <div class="composer">
    <div v-if="errorMessage" class="composer-error">{{ errorMessage }}</div>
    <Transition name="panel-pop">
      <div v-if="hasSuggestions" ref="suggestions" class="suggestions">
        <template v-if="slashVisible">
        <button
          v-for="(command, index) in slashSuggestions"
          :key="command.name"
          class="suggestion"
          :class="{ active: index === suggestionIndex }"
          @mousedown.prevent="applySlashSuggestion(command.name)"
        >
          <span class="suggestion-line">
            <span class="suggestion-name">
              <span class="suggestion-match">{{ command.name.slice(0, text.length) }}</span>{{ command.name.slice(text.length) }}
            </span>
            <span v-if="command.argumentHint" class="suggestion-arg">{{ command.argumentHint }}</span>
          </span>
          <span
            v-if="command.description"
            class="suggestion-description"
            :title="command.description"
          >
            {{ command.description }}
          </span>
        </button>
      </template>
      <template v-else>
        <button
          v-for="(path, index) in fileSuggestions"
          :key="path"
          class="suggestion suggestion-file"
          :class="{ active: index === suggestionIndex }"
          @mousedown.prevent="applyFileSuggestion(path)"
        >
          <span class="suggestion-name">{{ path }}</span>
        </button>
      </template>
      </div>
    </Transition>
    <div v-if="attachments.length > 0" class="attachments">
      <div v-for="image in attachments" :key="image.id" class="attachment">
        <img :src="image.dataUrl" class="attachment-image" />
        <button class="attachment-remove" title="Убрать" @click="removeAttachment(image.id)">
          <Icon name="x" :size="12" />
        </button>
      </div>
    </div>
    <Transition name="panel-pop">
      <div v-if="shellMode" class="shell-hint">
        <Icon class="row-icon" name="terminal" :size="13" />
        <span>Shell-команда: выполнится локально в каталоге сессии, вывод увидит Claude</span>
      </div>
    </Transition>
    <div class="composer-row">
      <button class="attach" title="Прикрепить изображение" @click="addFromDialog">
        <Icon name="image" :size="18" />
      </button>
      <button
        class="mic"
        :class="{ recording }"
        :disabled="preparing"
        :title="micTitle"
        @click="toggleRecording"
      >
        <span v-if="preparing" class="spinner" />
        <!-- Transition живет постоянно: иначе он монтируется сразу с каплей
             внутри, и enter-анимация появления не проигрывается. -->
        <Transition name="orb-swap">
          <VoiceOrb v-if="recording" key="orb" :read-level="readVoiceLevel" />
          <Icon v-else-if="!preparing" key="mic" name="mic" :size="18" />
        </Transition>
      </button>
      <div class="input-wrap" :class="{ 'shell-mode': shellMode }">
        <textarea
          ref="input"
          v-model="text"
          class="input"
          rows="2"
          :placeholder="placeholder"
          :readonly="recording"
          @keydown="onKeydown"
          @paste="addFromClipboard"
        />
        <span
          class="resize-handle"
          :class="{ dragging: resizingComposer }"
          title="Потяните вверх, чтобы увеличить поле ввода"
          @pointerdown.prevent="startComposerResize"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 4h8M2 8h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </span>
      </div>
      <button
        v-if="tab.busy && tab.running"
        class="stop"
        title="Остановить текущий ход (Esc)"
        aria-label="Остановить"
        @click="interrupt(tab.id)"
      >
        <Icon name="stop" :size="16" />
      </button>
      <button
        class="send"
        :class="{ queueing: tab.busy }"
        :title="tab.busy ? 'Встанет в очередь: Claude еще отвечает (Enter)' : 'Отправить (Enter)'"
        aria-label="Отправить"
        :disabled="!text.trim() && attachments.length === 0"
        @click="send"
      >
        <Icon name="arrowUp" :size="18" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.composer {
  border-top: 1px solid var(--border);
  background: var(--strip);
  padding: 10px 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.composer-error {
  color: var(--danger);
  font-size: 12px;
}

/* Shell-режим ("!"): строка ввода как в консоли, с явной подсказкой. */
.shell-hint {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  padding: 3px 9px;
  border: 1px solid var(--warning);
  border-radius: 8px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 12px;
}

.suggestions {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  max-height: 280px;
  overflow-y: auto;
}

.suggestion {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 8px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 13px;
  text-align: left;
  min-width: 0;
}

.suggestion.active {
  background: var(--accent-soft);
  color: var(--text);
}

.suggestion-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.suggestion-match {
  color: var(--accent);
  font-weight: 600;
}

.suggestion-arg {
  color: var(--text-faint);
  font-size: 12px;
}

.suggestion-description {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.suggestion-file {
  font-family: var(--mono);
}

.attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.attachment {
  position: relative;
}

.attachment-image {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid var(--border);
}

.attachment-remove {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: var(--surface-high);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
}

.composer-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.attach,
.mic {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: var(--surface-high);
  color: var(--text-dim);
  display: flex;
  align-items: center;
  justify-content: center;
}

.mic {
  position: relative;
}

.attach:hover,
.mic:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--text-faint);
}

.mic.recording {
  border-color: var(--accent);
  background: transparent;
  box-shadow: 0 0 18px var(--accent-glow);
}

.mic:disabled {
  opacity: 0.4;
  cursor: default;
}

.spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

/* Капля записи выплывает с упругим масштабом и мягко тает при остановке. */
.orb-swap-enter-active {
  transition: opacity 0.25s ease, transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.orb-swap-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease-in;
}

.orb-swap-enter-from,
.orb-swap-leave-to {
  opacity: 0;
  transform: scale(0.35);
}

.input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
}

.resize-handle {
  position: absolute;
  top: 3px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 18px;
  border-radius: 4px;
  color: var(--text-faint);
  cursor: ns-resize;
  opacity: 0;
  transition: opacity 0.15s ease, color 0.15s ease, background 0.15s ease;
}

/* Ручка видна только при наведении на поле или во время перетаскивания. */
.input-wrap:hover .resize-handle,
.resize-handle.dragging {
  opacity: 1;
}

.resize-handle:hover,
.resize-handle.dragging {
  color: var(--text);
  background: var(--hover);
}

.input {
  flex: 1;
  min-width: 0;
  width: 100%;
  resize: none;
  min-height: 56px;
  max-height: 50vh;
  padding: 10px 12px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  outline: none;
  line-height: 1.4;
  font-family: inherit;
  font-size: 14px;
}

.input:focus {
  border-color: var(--accent);
}

.input-wrap.shell-mode .input,
.input-wrap.shell-mode .input:focus {
  border-color: var(--warning);
  background: var(--warning-soft);
  font-family: var(--mono);
  font-size: 13px;
}

.send,
.stop {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  align-self: flex-end;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.send {
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--accent);
}

/* Идет ответ: отправка встанет в очередь, а не уйдет сразу - подсказываем
   это пунктирной рамкой и title. */
.send.queueing:not(:disabled) {
  border-style: dashed;
}

.send:not(:disabled):hover {
  background: var(--accent);
  color: var(--bg);
}

.stop {
  background: var(--danger-soft);
  border: 1px solid var(--danger);
  color: var(--danger);
}

.stop:hover {
  background: var(--danger);
  color: var(--bg);
}

.send:disabled {
  opacity: 0.4;
  cursor: default;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Подсказки и плашка shell-режима появляются мягко, а не рывком. */
.panel-pop-enter-active,
.panel-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.panel-pop-enter-from,
.panel-pop-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (max-width: 720px) {
  .composer {
    padding: 8px 10px 10px;
    gap: 6px;
  }

  .composer-error {
    font-size: 13px;
  }

  .composer-row {
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Поле ввода во всю ширину строкой выше, кнопки под ним: на узком экране
     четыре круглые кнопки в одной строке сжимали поле до пары букв. */
  .input-wrap {
    order: -1;
    flex-basis: 100%;
  }

  .stop,
  .send {
    margin-left: auto;
  }

  .stop + .send {
    margin-left: 0;
  }

  /* Кнопки по 44px: минимальная удобная площадка для пальца. */
  .attach,
  .mic,
  .send,
  .stop {
    width: 44px;
    height: 44px;
  }

  .attach svg,
  .mic svg,
  .send svg,
  .stop svg {
    width: 20px;
    height: 20px;
  }

  .input {
    min-height: 44px;
    padding: 10px 12px;
    /* 16px обязательны: iOS Safari зумит страницу на полях меньше. */
    font-size: 16px;
    /* Поле растет по мере набора, а пустое занимает одну строку: лента
       над композером на телефоне получает больше высоты. */
    field-sizing: content;
  }

  .input-wrap.shell-mode .input {
    font-size: 16px;
  }

  /* Ручка высоты нужна мыши; на тач-экране только мешает полю. */
  .resize-handle {
    display: none;
  }

  .suggestions {
    max-height: 42vh;
    padding: 6px;
    border-radius: 12px;
  }

  .suggestion {
    gap: 2px;
    padding: 10px 10px;
    border-radius: 10px;
    font-size: 15px;
  }

  .suggestion-arg,
  .suggestion-description {
    font-size: 13px;
  }

  .shell-hint {
    padding: 5px 10px;
    font-size: 13px;
  }

  .attachment-image {
    width: 72px;
    height: 72px;
  }

  .attachment-remove {
    top: -8px;
    right: -8px;
    width: 26px;
    height: 26px;
  }

  .attachment-remove svg {
    width: 14px;
    height: 14px;
  }
}
</style>
