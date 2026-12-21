<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";

import { useComposerSuggestions } from "../../lib/composables/useComposerSuggestions";
import { useImageAttachments } from "../../lib/composables/useImageAttachments";
import { compactViewport } from "../../lib/composables/useSidebarVisibility";
import { useVoiceInput, voiceCaptureAvailable } from "../../lib/composables/useVoiceInput";
import { interrupt, sendMessage } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ComposerActions from "./ComposerActions.vue";
import ComposerAttachments from "./ComposerAttachments.vue";
import ComposerInput from "./ComposerInput.vue";
import ComposerSuggestions from "./ComposerSuggestions.vue";
import VoiceOrb from "./VoiceOrb.vue";

const props = defineProps<{ tab: SessionTab }>();

const text = ref("");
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

onMounted(() => window.addEventListener("keydown", onGlobalKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onGlobalKeydown));

/** Возвращает фокус и каретку сразу после вставленного транскрипта. */
function restoreCaretAfterRecording(): void {
  inputArea.value?.focusAt(recordingPrefix.length + recordingInsertedLength);
}
</script>

<template>
  <div class="composer">
    <div v-if="errorMessage" class="composer-error">{{ errorMessage }}</div>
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
