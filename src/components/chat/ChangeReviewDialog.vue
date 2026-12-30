<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import {
  checkpointDiff,
  restoreCheckpointFile,
  type ChangedFile,
  type ChangesSummary,
} from "../../lib/api/checkpoints";
import { generateCommitMessage } from "../../lib/api/commit-message";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import {
  buildReviewPrompt,
  describeChanges,
  type ChangeReviewScope,
} from "../../lib/modules/change-review";
import { looksLikeToolMarkup, TOOL_MARKUP_ERROR } from "../../lib/modules/commit-message-generation";
import { DEFAULT_MODEL_VALUE } from "../../lib/modules/models";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ChangeReviewFile from "./ChangeReviewFile.vue";

/** Что изменилось за ход или смену автопилота: сводный diff по файлам,
 *  откат отдельного файла к снимку и read-only ревью diff моделью. */
const props = defineProps<{ tab: SessionTab; scope: ChangeReviewScope }>();
const emit = defineEmits<{ close: [] }>();

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".review-close" });
let disposeOverlay: (() => void) | null = null;
let disposed = false;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  void loadSummary();
});
onBeforeUnmount(() => {
  disposed = true;
  disposeOverlay?.();
});

const summary = ref<ChangesSummary | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const expandedPath = ref<string | null>(null);
const revertingPath = ref<string | null>(null);
/** Файлы, уже возвращенные к снимку в этом открытом окне. */
const revertedPaths = ref<Set<string>>(new Set());
/** Файл, для которого откат ждет подтверждения вторым нажатием. */
const confirmPath = ref<string | null>(null);
const notice = ref<{ text: string; error: boolean } | null>(null);
const reviewing = ref(false);
const reviewText = ref("");
const reviewError = ref<string | null>(null);
const reviewTokens = ref(0);

const statsLabel = computed(() => (summary.value ? describeChanges(summary.value) : ""));
const sendTitle = computed<TooltipContent>(() => {
  if (reviewing.value) return { description: "Ревью модели", note: "Модель уже смотрит diff: дождитесь ответа" };
  if (loading.value) return { description: "Ревью модели", note: "Изменения еще загружаются" };
  if (!summary.value || summary.value.files.length === 0) {
    return { description: "Ревью модели", note: "Изменений нет: ревью нечего смотреть" };
  }
  if (reviewText.value) return { description: "Отправить diff на ревью модели еще раз" };
  return {
    description: "Модель проверит diff и перечислит ошибки и риски",
    lines: ["Только чтение: файлы и инструменты модели недоступны", "Ответ появится здесь же, под списком файлов"],
  };
});
const doneTitle = computed<TooltipContent>(() =>
  revertingPath.value
    ? { description: "Закрыть окно", note: "Идет откат файла: дождитесь конца" }
    : { description: "Закрыть окно" },
);
const emptyText = computed(() =>
  scopeTitleIsTurn()
    ? "За этот ход файлы не менялись: показывать нечего. Закройте окно и вернитесь к работе."
    : "С момента снимка файлы не менялись: показывать нечего. Закройте окно и вернитесь к работе.",
);

function scopeTitleIsTurn(): boolean {
  return props.scope.title === "Что изменилось за ход";
}
const reviewProgressLabel = computed(() => {
  if (!reviewing.value) return "";
  if (reviewTokens.value > 0) {
    return `Модель смотрит изменения · ~${reviewTokens.value} ток.`;
  }
  return "Модель смотрит изменения…";
});

async function loadSummary(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const loaded = await checkpointDiff(props.tab.cwd, props.scope.fromId, props.scope.toId);
    if (disposed) return;
    summary.value = loaded;
    if (!loaded.files.some((file) => file.path === expandedPath.value)) {
      expandedPath.value = loaded.files[0]?.path ?? null;
    }
  } catch (caught) {
    if (!disposed) {
      summary.value = null;
      error.value = describeError(caught);
    }
  } finally {
    if (!disposed) loading.value = false;
  }
}

function toggleFile(file: ChangedFile): void {
  expandedPath.value = expandedPath.value === file.path ? null : file.path;
}

/** Первое нажатие просит подтверждение, второе - откатывает файл. */
function requestRevert(file: ChangedFile): void {
  if (revertingPath.value || props.tab.busy || revertedPaths.value.has(file.path)) return;
  if (confirmPath.value !== file.path) {
    confirmPath.value = file.path;
    return;
  }
  confirmPath.value = null;
  void revertFile(file);
}

async function revertFile(file: ChangedFile): Promise<void> {
  if (revertingPath.value || props.tab.busy) return;
  revertingPath.value = file.path;
  notice.value = null;
  try {
    const outcome = await restoreCheckpointFile(props.tab.cwd, props.scope.fromId, file.path);
    if (disposed) return;
    const next = new Set(revertedPaths.value);
    next.add(file.path);
    revertedPaths.value = next;
    notice.value = {
      text: outcome.changed
        ? `Файл возвращен к снимку: ${file.path}`
        : `Файл уже совпадал со снимком: ${file.path}`,
      error: false,
    };
  } catch (caught) {
    if (!disposed) notice.value = { text: describeError(caught), error: true };
  } finally {
    if (!disposed) revertingPath.value = null;
  }
}

function reviewModelFlag(): string | undefined {
  return props.tab.modelChoice && props.tab.modelChoice !== DEFAULT_MODEL_VALUE
    ? props.tab.modelChoice
    : undefined;
}

async function startReview(): Promise<void> {
  if (!summary.value || summary.value.files.length === 0 || reviewing.value) return;
  reviewing.value = true;
  reviewError.value = null;
  reviewText.value = "";
  reviewTokens.value = 0;
  let streamed = "";
  try {
    const prompt = buildReviewPrompt(props.scope.title, summary.value);
    const text = await generateCommitMessage(
      { cwd: props.tab.cwd, model: reviewModelFlag(), prompt },
      (event) => {
        if (disposed) return;
        if (event.outputTokens !== undefined) reviewTokens.value = event.outputTokens;
        if (event.delta) {
          streamed += event.delta;
          // Служебную разметку вызова инструментов не показываем.
          if (!looksLikeToolMarkup(streamed)) reviewText.value = streamed;
          if (event.outputTokens === undefined) {
            reviewTokens.value = Math.ceil(streamed.length / 4);
          }
        }
      },
    );
    if (disposed) return;
    if (looksLikeToolMarkup(text)) {
      reviewText.value = "";
      reviewError.value = TOOL_MARKUP_ERROR;
    } else if (text.trim()) {
      reviewText.value = text.trim();
    }
  } catch (caught) {
    if (!disposed) reviewError.value = describeError(caught);
  } finally {
    if (!disposed) reviewing.value = false;
  }
}

function requestClose(): void {
  if (revertingPath.value) return;
  emit("close");
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="review-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="review-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-review-title"
        :aria-busy="loading || Boolean(revertingPath) || reviewing"
        @click.stop
      >
        <header class="review-header">
          <div class="review-heading">
            <h2 id="change-review-title" class="review-title">{{ scope.title }}</h2>
            <p class="review-subtitle">{{ scope.subtitle }}</p>
          </div>
          <div class="review-header-side">
            <span v-if="summary && summary.files.length > 0" class="review-stats">{{ statsLabel }}</span>
            <button
              class="review-close"
              type="button"
              aria-label="Закрыть"
              v-tooltip="doneTitle"
              :disabled="Boolean(revertingPath)"
              @click="requestClose"
            >
              <Icon name="x" :size="14" />
            </button>
          </div>
        </header>

        <div class="review-body">
          <p v-if="loading" class="review-state" role="status">
            <Icon class="review-spinner row-icon" name="asterisk" :size="12" />
            Собираю изменения…
          </p>
          <div v-else-if="error" class="review-error-block">
            <p class="review-state error" role="alert">{{ error }}</p>
            <button class="review-retry" type="button" @click="loadSummary">Повторить</button>
          </div>
          <p v-else-if="summary && summary.files.length === 0" class="review-state">
            {{ emptyText }}
          </p>
          <template v-else-if="summary">
            <p v-if="notice" class="review-notice" :class="{ error: notice.error }" role="status">
              {{ notice.text }}
            </p>
            <div class="review-files">
              <ChangeReviewFile
                v-for="file in summary.files"
                :key="file.path"
                :file="file"
                :expanded="expandedPath === file.path"
                :reverting="revertingPath === file.path"
                :confirming="confirmPath === file.path"
                :reverted="revertedPaths.has(file.path)"
                :busy="tab.busy"
                @toggle="toggleFile(file)"
                @revert="requestRevert(file)"
              />
            </div>
          </template>
        </div>

        <section v-if="reviewing || reviewText || reviewError" class="review-result" aria-label="Ревью">
          <div v-if="reviewing" class="review-progress-wrap">
            <div class="review-progress" role="progressbar" aria-label="Ревью изменений">
              <span class="review-progress-fill" />
            </div>
            <span class="review-progress-label">{{ reviewProgressLabel }}</span>
          </div>
          <p v-if="reviewError" class="review-state error" role="alert">{{ reviewError }}</p>
          <pre v-if="reviewText" class="review-output">{{ reviewText }}</pre>
        </section>

        <footer class="review-actions">
          <span v-if="reviewing || reviewText || reviewError" class="review-hint">
            Ревью смотрит только diff: файлы и инструменты модели недоступны
          </span>
          <button
            class="review-send"
            type="button"
            :disabled="reviewing || loading || !summary || summary.files.length === 0"
            v-tooltip="sendTitle"
            @click="startReview"
          >
            {{ reviewing ? "Смотрю…" : reviewText ? "Отправить еще раз" : "Отправить на ревью" }}
          </button>
          <button
            class="review-done"
            type="button"
            :disabled="Boolean(revertingPath)"
            v-tooltip="doneTitle"
            @click="requestClose"
          >
            Закрыть
          </button>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.review-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.review-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 960px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  padding: 14px 16px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.review-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.review-heading {
  min-width: 0;
}

.review-title {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.review-subtitle {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.review-header-side {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.review-stats {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
}

.review-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.review-close:disabled {
  opacity: 0.45;
}

.review-body {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.review-state {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.45;
}

.review-state.error {
  color: var(--danger);
}

.review-spinner {
  animation: review-spin 1.5s linear infinite;
}

@keyframes review-spin {
  to {
    transform: rotate(360deg);
  }
}

.review-error-block {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.review-retry {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.review-retry:hover {
  color: var(--text);
  background: var(--hover);
}

.review-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
}

.review-notice.error {
  color: var(--danger);
}

.review-files {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.review-progress-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.review-progress {
  position: relative;
  flex: 1;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--border);
}

.review-progress-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 38%;
  border-radius: inherit;
  background: var(--accent);
  animation: review-progress-slide 1.25s ease-in-out infinite;
}

@keyframes review-progress-slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(265%);
  }
}

.review-progress-label {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-output {
  margin: 0;
  max-height: 200px;
  overflow: auto;
  color: var(--text);
  font-family: var(--font);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.review-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

.review-hint {
  flex: 1;
  min-width: 160px;
  color: var(--text-faint);
  font-size: 11px;
  line-height: 1.35;
}

.review-send,
.review-done {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.review-send {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.review-send:hover:not(:disabled) {
  filter: brightness(1.08);
}

.review-done:hover:not(:disabled),
.review-retry:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.review-send:disabled,
.review-done:disabled,
.review-retry:disabled {
  opacity: 0.55;
}

/* Недоступное ревью (показывать нечего) - приглушенно-серое, как
   недоступный «Откатить ход», а не яркая акцентная кнопка. */
.review-send:disabled {
  border-color: var(--border);
  background: transparent;
  color: var(--text-faint);
  filter: none;
  cursor: default;
}

@media (max-width: 720px) {
  .review-backdrop {
    align-items: flex-end;
  }

  .review-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 90 / 100);
    padding: 12px 12px calc(12px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .review-title {
    font-size: 18px;
  }

  .review-subtitle,
  .review-state,
  .review-notice {
    font-size: 13px;
  }

  .review-close {
    width: 42px;
    height: 42px;
  }

  .review-send,
  .review-done,
  .review-retry {
    min-height: 44px;
    padding: 10px 14px;
    font-size: 14px;
    border-radius: 10px;
  }

  .review-send,
  .review-done {
    flex: 1;
  }

  .review-hint {
    flex-basis: 100%;
    font-size: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .review-spinner,
  .review-progress-fill {
    animation: none;
  }

  .review-progress-fill {
    width: 40%;
  }
}
</style>
