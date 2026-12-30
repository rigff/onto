<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";

import { useComposerSuggestions } from "../../lib/composables/useComposerSuggestions";
import { useImageAttachments } from "../../lib/composables/useImageAttachments";
import { useImageDrop } from "../../lib/composables/useImageDrop";
import { compactViewport } from "../../lib/composables/useSidebarVisibility";
import { useVoiceInput, voiceCaptureAvailable } from "../../lib/composables/useVoiceInput";
import { composerDraft, setComposerDraft } from "../../lib/modules/composer-drafts";
import { isTauri } from "../../lib/api/transport";
import { composerHistory } from "../../lib/modules/composer-history";
import { insertMentions, mentionPathFor } from "../../lib/modules/composer-mentions";
import { interrupt, sendMessage } from "../../lib/modules/session-manager";
import { settingsTabActive } from "../../lib/modules/settings-tab";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ComposerActions from "./ComposerActions.vue";
import ComposerAttachments from "./ComposerAttachments.vue";
import ComposerInput from "./ComposerInput.vue";
import ComposerSuggestions from "./ComposerSuggestions.vue";
import VoiceOrb from "./VoiceOrb.vue";
import { isFolderMissing } from "../../lib/modules/session-folder";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

// Текст живет в хранилище черновиков по вкладке: при переключении вкладок
// поле показывает черновик именно выбранной сессии.
const text = computed<string>({
  get: () => composerDraft(props.tab.id),
  set: (value) => setComposerDraft(props.tab.id, value),
});
const inputArea = useTemplateRef<InstanceType<typeof ComposerInput>>("inputArea");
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
      ? "Остановить запись (Esc или Ctrl+Shift+Space)"
      : "Записать голосовое сообщение (Ctrl+Shift+Space: нажатие или удержание)"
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
  attachmentError,
  addFromDialog,
  addFiles,
  addFromClipboard,
  remove: removeAttachment,
  clear: clearAttachments,
} = useImageAttachments(() => props.tab.id);

/** Папка сессии пропала: отправка блокируется с понятной причиной. */
const sendError = ref<string | null>(null);
const folderMissing = computed(() => isFolderMissing(props.tab.cwd));
const folderMissingReason = computed(() =>
  folderMissing.value
    ? "Папка сессии удалена: восстановите worktree или уберите сессию из списка"
    : null,
);
watch(folderMissing, (missing) => {
  if (!missing) sendError.value = null;
});

/** Ошибки голоса, вложений и блокировки отправки живут в одной строке над композером. */
const composerError = computed(
  () => attachmentError.value ?? sendError.value ?? errorMessage.value,
);

const {
  dragging: imageDragging,
  onDragOver: onImageDragOver,
  onDragLeave: onImageDragLeave,
  onDrop: onImageDrop,
} = useImageDrop(addFiles);

const {
  suggestionIndex,
  slashSuggestions,
  slashVisible,
  fileSuggestions,
  hasSuggestions,
  handleSuggestionKey,
  applySlashSuggestion,
  applyFileSuggestion,
} = useComposerSuggestions({ text, recording, cwd: () => props.tab.cwd });

/** Ввод начинается с "!": это shell-команда; подсказка живет в композере. */
const shellMode = computed(() => text.value.trim().startsWith("!"));

// Вкладка, в которой началась диктовка: переключение вкладок не должно
// дописывать чужую речь в черновик другой сессии.
let recordingTabId: string | null = null;

// Пока идет запись, живой транскрипт подставляется в позицию каретки.
watch(
  transcript,
  (value) => {
    if (!recording.value || recordingTabId !== props.tab.id) return;
    recordingInsertedLength = value.length;
    text.value = recordingPrefix + value + recordingSuffix;
  },
  { flush: "sync" },
);

// Ушли с вкладки во время записи - останавливаем диктовку: частичный текст
// уже сохранен в черновике исходной вкладки.
watch(
  () => props.tab.id,
  () => {
    if (recording.value) void stopVoice();
  },
);

// Модель могла догрузиться уже после смены вкладки: такую запись глушим сразу.
watch(recording, (active) => {
  if (active && recordingTabId !== props.tab.id) void stopVoice();
});

async function send(): Promise<void> {
  const message = text.value.trim();
  // Одинокий "!" - только вход в shell-режим, команды еще нет.
  if (message === "!") return;
  if (folderMissing.value) {
    sendError.value = "Папка сессии удалена: продолжить нельзя. Восстановите worktree или уберите сессию из списка.";
    return;
  }
  const images = attachments.value.map((item) => item.dataUrl);
  if (!message && images.length === 0) return;
  sendError.value = null;
  // Отправка завершает диктовку: иначе распознавание продолжит дописывать
  // старый транскрипт в уже очищенное поле.
  if (recording.value) await stopVoice();
  text.value = "";
  resetHistoryNavigation();
  clearAttachments();
  await sendMessage(props.tab.id, message, images);
}

// Листание отправленных реплик стрелками вверх/вниз, как в терминале:
// -1 - обычный ввод, иначе индекс в истории вкладки.
let historyIndex = -1;
let historyDraft = "";

function resetHistoryNavigation(): void {
  historyIndex = -1;
  historyDraft = "";
}

watch(() => props.tab.id, resetHistoryNavigation);

function handleHistoryKey(event: KeyboardEvent): boolean {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
  const target = event.target;
  if (!(target instanceof HTMLTextAreaElement)) return false;
  if (target.selectionStart !== target.selectionEnd) return false;
  const history = composerHistory(props.tab.id);
  if (history.length === 0) return false;
  if (event.key === "ArrowUp") {
    // С непустым текстом стрелка вверх уводит в историю только с начала строки.
    if (historyIndex === -1 && target.selectionStart !== 0) return false;
    if (historyIndex === -1) historyDraft = text.value;
    const nextIndex = historyIndex === -1 ? history.length - 1 : historyIndex - 1;
    if (nextIndex < 0) return true;
    historyIndex = nextIndex;
    text.value = history[nextIndex] ?? "";
  } else {
    if (historyIndex === -1) return false;
    const nextIndex = historyIndex + 1;
    if (nextIndex >= history.length) {
      historyIndex = -1;
      text.value = historyDraft;
    } else {
      historyIndex = nextIndex;
      text.value = history[nextIndex] ?? "";
    }
  }
  void nextTick(() => inputArea.value?.focusAt(text.value.length));
  return true;
}

function onKeydown(event: KeyboardEvent): void {
  // Во время диктовки Esc останавливает запись и не доходит до глобального
  // обработчика, который прервал бы идущий ход Claude.
  if (event.key === "Escape" && recording.value) {
    event.preventDefault();
    event.stopPropagation();
    void stopVoice();
    restoreCaretAfterRecording();
    return;
  }
  // Режим разрешений переключается глобально по Ctrl+Shift+M (App.vue):
  // Shift+Tab здесь оставлен браузеру как обычный переход фокуса назад.
  if (hasSuggestions.value && handleSuggestionKey(event)) {
    return;
  }
  if (handleHistoryKey(event)) {
    event.preventDefault();
    return;
  }
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void send();
  }
}

async function toggleRecording(): Promise<void> {
  if (recording.value) {
    await stopVoice();
    restoreCaretAfterRecording();
    return;
  }
  // Запоминаем каретку: распознанный текст допишется именно в это место.
  const caret = inputArea.value?.caretPosition() ?? text.value.length;
  recordingPrefix = text.value.slice(0, caret);
  recordingSuffix = text.value.slice(caret);
  recordingInsertedLength = 0;
  recordingTabId = props.tab.id;
  await startVoice(() => {
    // Итоговый текст уже в поле; пользователь правит и отправляет.
  });
}

// Голосовой хоткей: короткое нажатие Ctrl+Shift+Space переключает запись
// (как раньше), удержание - push-to-talk: пишем, пока клавиша зажата.
// Порог удержания отделяет одно от другого: до него решение не принято.
const PUSH_TO_TALK_HOLD_MS = 300;
let pushToTalkTimer: number | undefined;
let pushToTalkHeld = false;
let pushToTalkActive = false;

function clearPushToTalkTimer(): void {
  if (pushToTalkTimer !== undefined) {
    window.clearTimeout(pushToTalkTimer);
    pushToTalkTimer = undefined;
  }
}

/** Диктовка идет в поле сессии: в настройках, чужих полях ввода и поверх
 *  модальных диалогов сессия скрыта или перекрыта, поэтому хоткей молчит. */
function voiceHotkeyAllowed(event: KeyboardEvent): boolean {
  if (settingsTabActive.value) return false;
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "SELECT")
  ) {
    return false;
  }
  return !document.querySelector("[aria-modal='true']");
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.code !== "Space") return;
  if (!voiceHotkeyAllowed(event)) return;
  event.preventDefault();
  if (event.repeat) return;
  clearPushToTalkTimer();
  pushToTalkHeld = true;
  pushToTalkTimer = window.setTimeout(() => {
    pushToTalkTimer = undefined;
    if (!pushToTalkHeld) return;
    // Клавишу держат: пишем, пока ее не отпустят (или глушим уже идущую запись).
    if (recording.value || preparing.value) {
      pushToTalkActive = false;
      void stopVoice();
      restoreCaretAfterRecording();
      return;
    }
    pushToTalkActive = true;
    void toggleRecording();
  }, PUSH_TO_TALK_HOLD_MS);
}

function onGlobalKeyup(event: KeyboardEvent): void {
  if (event.code !== "Space" || !pushToTalkHeld) return;
  pushToTalkHeld = false;
  if (pushToTalkTimer !== undefined) {
    // Короткое нажатие: привычное переключение записи.
    clearPushToTalkTimer();
    void toggleRecording();
    return;
  }
  if (!pushToTalkActive) return;
  pushToTalkActive = false;
  if (recording.value || preparing.value) {
    void stopVoice();
    restoreCaretAfterRecording();
  }
}

/** Окно потеряло фокус (Alt+Tab, клик в другое приложение): keyup может не
 *  прийти, поэтому удержание push-to-talk отпускаем сами, не оставляя
 *  микрофон включенным до ручной остановки. */
function releasePushToTalk(): void {
  const wasHeld = pushToTalkHeld || pushToTalkTimer !== undefined;
  pushToTalkHeld = false;
  clearPushToTalkTimer();
  const wasActive = pushToTalkActive;
  pushToTalkActive = false;
  if (wasHeld && !wasActive) return;
  if (wasActive && (recording.value || preparing.value)) {
    void stopVoice();
    restoreCaretAfterRecording();
  }
}

function onVisibilityChange(): void {
  if (document.hidden) releasePushToTalk();
}

// Запись закончилась сама (Esc, кнопка, ошибка): push-to-talk отпускаем.
watch(recording, (active) => {
  if (!active && !preparing.value) pushToTalkActive = false;
});

onMounted(() => {
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("keyup", onGlobalKeyup);
  window.addEventListener("blur", releasePushToTalk);
  document.addEventListener("visibilitychange", onVisibilityChange);
});
onBeforeUnmount(() => {
  clearPushToTalkTimer();
  window.removeEventListener("keydown", onGlobalKeydown);
  window.removeEventListener("keyup", onGlobalKeyup);
  window.removeEventListener("blur", releasePushToTalk);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});

// На десктопе файлы и папки можно бросить в окно: Tauri отдает их пути,
// они дописываются @-упоминаниями в каретку (или в конец текста).
const composerRoot = ref<HTMLElement | null>(null);
let stopDragDrop: (() => void) | null = null;
let dragDropDisposed = false;

/** Дроп принимает только видимый композер сессии: на вкладке настроек и
 *  поверх модальных диалогов он скрыт или перекрыт. */
function dropAllowed(): boolean {
  if (settingsTabActive.value) return false;
  return !document.querySelector("[aria-modal='true']");
}

function insertDroppedPaths(paths: string[]): void {
  if (paths.length === 0 || !dropAllowed()) return;
  const mentions = paths.map((path) => mentionPathFor(props.tab.cwd, path));
  const inputFocused =
    document.activeElement instanceof Node && composerRoot.value?.contains(document.activeElement);
  const caret = inputFocused
    ? (inputArea.value?.caretPosition() ?? text.value.length)
    : text.value.length;
  const next = insertMentions(text.value, caret, mentions);
  if (next.text === text.value) return;
  text.value = next.text;
  void nextTick(() => inputArea.value?.focusAt(next.caret));
}

onMounted(() => {
  if (!isTauri()) return;
  void (async () => {
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
        if (dragDropDisposed) return;
        if (event.payload.type === "drop") insertDroppedPaths(event.payload.paths);
      });
      if (dragDropDisposed) unlisten();
      else stopDragDrop = unlisten;
    } catch {
      // Без Tauri API пути не получить: картинки обрабатывает HTML5 drop.
    }
  })();
});
onBeforeUnmount(() => {
  dragDropDisposed = true;
  stopDragDrop?.();
});

/** Возвращает фокус и каретку сразу после вставленного транскрипта. */
function restoreCaretAfterRecording(): void {
  inputArea.value?.focusAt(recordingPrefix.length + recordingInsertedLength);
}
</script>

<template>
  <div
    ref="composerRoot"
    class="composer"
    :class="{ 'drag-over': imageDragging }"
    @dragover="onImageDragOver"
    @dragleave="onImageDragLeave"
    @drop="onImageDrop"
  >
    <div v-if="composerError" class="composer-error" role="alert">{{ composerError }}</div>
    <ComposerSuggestions
      :text="text"
      :visible="hasSuggestions"
      :slash-visible="slashVisible"
      :slash-suggestions="slashSuggestions"
      :file-suggestions="fileSuggestions"
      :suggestion-index="suggestionIndex"
      @apply-slash="applySlashSuggestion"
      @apply-file="applyFileSuggestion"
    />
    <ComposerAttachments :attachments="attachments" @remove="removeAttachment" />
    <Transition name="panel-pop">
      <div v-if="shellMode" class="shell-hint">
        <Icon class="row-icon" name="terminal" :size="13" />
        <span>Shell-команда: выполнится локально в каталоге сессии, вывод увидит Claude</span>
      </div>
    </Transition>
    <div class="composer-row">
      <button class="attach" v-tooltip="'Прикрепить изображение'" @click="addFromDialog">
        <Icon name="image" :size="18" />
      </button>
      <button
        class="mic"
        :class="{ recording }"
        :disabled="preparing"
        v-tooltip="micTitle"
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
      <ComposerInput
        ref="inputArea"
        v-model="text"
        :placeholder="placeholder"
        :recording="recording"
        @keydown="onKeydown"
        @paste="addFromClipboard"
      />
      <ComposerActions
        :running="tab.busy && tab.running"
        :queueing="tab.busy"
        :disabled="!text.trim() && attachments.length === 0"
        :blocked-reason="folderMissingReason"
        @stop="interrupt(tab.id)"
        @send="send"
      />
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

/* Картинки тащат прямо в поле: пунктирная рамка показывает, что отпускать можно. */
.composer.drag-over {
  outline: 2px dashed var(--accent);
  outline-offset: -6px;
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

/* Плашка shell-режима появляется мягко, а не рывком. */
.panel-pop-enter-active,
.panel-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.panel-pop-enter-from,
.panel-pop-leave-to {
  opacity: 0;
  transform: translateY(6px);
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
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.2s ease,
    opacity 0.15s ease,
    transform 0.12s ease;
}

.mic {
  position: relative;
}

.attach:hover,
.mic:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--text-faint);
}

.attach:active,
.mic:not(:disabled):active {
  transform: scale(0.92);
}

.mic.recording {
  border-color: var(--accent);
  background: transparent;
  box-shadow: 0 0 18px var(--accent-glow);
  /* Ореол записи дышит: кнопка заметна боковым зрением, пока идет запись. */
  animation: mic-glow 2.2s ease-in-out infinite;
}

@keyframes mic-glow {
  0%,
  100% {
    box-shadow: 0 0 12px var(--accent-glow);
  }
  50% {
    box-shadow: 0 0 24px var(--accent-glow);
  }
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

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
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

  /* Кнопки по 44px: минимальная удобная площадка для пальца. */
  .attach,
  .mic {
    width: 44px;
    height: 44px;
  }

  .attach svg,
  .mic svg {
    width: 20px;
    height: 20px;
  }

  .shell-hint {
    padding: 5px 10px;
    font-size: 13px;
  }
}

/* Reduced motion: убираем масштабы и разъезды, оставляя цветовые отклики. */
@media (prefers-reduced-motion: reduce) {
  .attach,
  .mic {
    transition: none;
  }

  .attach:active,
  .mic:not(:disabled):active,
  .orb-swap-enter-from,
  .orb-swap-leave-to,
  .panel-pop-enter-from,
  .panel-pop-leave-to {
    transform: none;
  }

  .mic.recording,
  .spinner {
    animation: none;
  }
}
</style>
