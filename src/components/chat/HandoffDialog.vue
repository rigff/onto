<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { generateCommitMessage } from "../../lib/api/commit-message";
import { copyText } from "../../lib/modules/code-copy";
import { setComposerDraft } from "../../lib/modules/composer-drafts";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { buildFallbackHandoff, buildHandoffPrompt } from "../../lib/modules/handoff";
import { closeHandoffDialog } from "../../lib/modules/handoff-dialog";
import { DEFAULT_MODEL_VALUE } from "../../lib/modules/models";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { specFor } from "../../lib/modules/session-spec";
import { activeTab, createSession, tabs } from "../../lib/modules/session-manager";
import { focusComposer } from "../../lib/modules/ui-focus";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Handoff-бриф (B8): короткая сводка сессии для продолжения в новой
 *  сессии или на другом устройстве; модель пишет по переписке и задаче. */
const props = defineProps<{ tabId: string }>();

const tab = computed(() => tabs.find((candidate) => candidate.id === props.tabId) ?? null);
const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".handoff-close" });
let disposeOverlay: (() => void) | null = null;
let disposed = false;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  void generate();
});
onBeforeUnmount(() => {
  disposed = true;
  disposeOverlay?.();
});

const brief = ref("");
const generating = ref(false);
const tokens = ref(0);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const opening = ref(false);

function requestClose(): void {
  closeHandoffDialog();
}

function modelFlag(): string | undefined {
  const current = tab.value;
  return current?.modelChoice && current.modelChoice !== DEFAULT_MODEL_VALUE
    ? current.modelChoice
    : undefined;
}

async function generate(): Promise<void> {
  const current = tab.value;
  if (!current || generating.value) return;
  generating.value = true;
  error.value = null;
  notice.value = null;
  tokens.value = 0;
  brief.value = "";
  let streamed = "";
  try {
    const prompt = buildHandoffPrompt(current, specFor(current.id));
    const text = await generateCommitMessage(
      { cwd: current.cwd, model: modelFlag(), prompt },
      (event) => {
        if (disposed) return;
        if (event.outputTokens !== undefined) tokens.value = event.outputTokens;
        if (event.delta) {
          streamed += event.delta;
          brief.value = streamed;
          if (event.outputTokens === undefined) tokens.value = Math.ceil(streamed.length / 4);
        }
      },
    );
    if (!disposed && text.trim()) brief.value = text.trim();
  } catch (caught) {
    if (!disposed) error.value = describeError(caught);
  } finally {
    if (!disposed) generating.value = false;
  }
}

function useFallback(): void {
  const current = tab.value;
  if (!current) return;
  error.value = null;
  brief.value = buildFallbackHandoff(current, specFor(current.id));
}

async function copyBrief(): Promise<void> {
  if (!brief.value.trim()) return;
  if (await copyText(brief.value)) notice.value = "Бриф скопирован";
}

async function openInNewSession(): Promise<void> {
  const current = tab.value;
  if (!current || opening.value || !brief.value.trim()) return;
  opening.value = true;
  try {
    await createSession(current.cwd);
    const created = activeTab.value;
    if (created) {
      setComposerDraft(created.id, brief.value);
      focusComposer();
    }
    requestClose();
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    opening.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="handoff-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="handoff-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="handoff-dialog-title"
        :aria-busy="generating || opening"
        @click.stop
      >
        <header class="handoff-header">
          <div class="handoff-heading">
            <h2 id="handoff-dialog-title" class="handoff-title">Handoff-бриф</h2>
            <p class="handoff-subtitle">
              Короткая сводка сессии «{{ tab?.title ?? "" }}» для новой сессии или другого
              устройства: цель, сделано, осталось, риски.
            </p>
          </div>
          <button
            class="handoff-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <div v-if="generating" class="handoff-progress-wrap">
          <div class="handoff-progress" role="progressbar" aria-label="Сборка брифа">
            <span class="handoff-progress-fill" />
          </div>
          <span class="handoff-progress-label">
            {{ tokens > 0 ? `Модель собирает бриф · ~${tokens} ток.` : "Модель собирает бриф…" }}
          </span>
        </div>
        <textarea
          v-model="brief"
          class="handoff-text"
          rows="12"
          spellcheck="false"
          aria-label="Текст handoff-брифа"
          placeholder="Бриф появится здесь: его можно поправить перед отправкой."
          :disabled="generating || opening"
          v-tooltip="generating || opening ? 'Дождитесь конца операции' : null"
        />
        <p v-if="error" class="handoff-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="handoff-notice" role="status">{{ notice }}</p>
        <div class="handoff-actions">
          <button
            class="handoff-link"
            type="button"
            :disabled="generating || opening"
            v-tooltip="generating || opening ? 'Дождитесь конца операции' : 'Собрать бриф из задачи и последнего ответа без обращения к модели'"
            @click="useFallback"
          >
            Без модели
          </button>
          <button
            v-if="error"
            class="handoff-link"
            type="button"
            :disabled="generating"
            v-tooltip="generating ? 'Генерирую бриф...' : 'Повторить генерацию брифа'"
            @click="generate"
          >
            Повторить
          </button>
          <span class="handoff-spacer" />
          <button
            class="handoff-button"
            type="button"
            :disabled="generating || opening || !brief.trim()"
            v-tooltip="
              generating || opening
                ? 'Дождитесь конца операции'
                : !brief.trim()
                  ? 'Бриф пока пуст: соберите его'
                  : 'Скопировать бриф в буфер'
            "
            @click="copyBrief"
          >
            Скопировать
          </button>
          <button
            class="handoff-button primary"
            type="button"
            :disabled="generating || opening || !brief.trim()"
            v-tooltip="
              generating || opening
                ? 'Дождитесь конца операции'
                : !brief.trim()
                  ? 'Бриф пока пуст: соберите его'
                  : 'Открыть бриф в новой сессии'
            "
            @click="openInNewSession"
          >
            В новую сессию
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.handoff-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.handoff-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 640px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.handoff-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.handoff-heading {
  min-width: 0;
}

.handoff-title {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.handoff-subtitle {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.handoff-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
}

.handoff-close:hover {
  color: var(--text);
  background: var(--hover);
}

.handoff-progress-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.handoff-progress {
  position: relative;
  flex: 1;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--border);
}

.handoff-progress-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 38%;
  border-radius: inherit;
  background: var(--accent);
  animation: handoff-progress-slide 1.25s ease-in-out infinite;
}

@keyframes handoff-progress-slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(265%);
  }
}

.handoff-progress-label {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.handoff-text {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--font);
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.handoff-text:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.handoff-text:disabled {
  opacity: 0.7;
}

.handoff-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.handoff-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
}

.handoff-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.handoff-spacer {
  flex: 1;
}

.handoff-link {
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 12px;
}

.handoff-link:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.handoff-button {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.handoff-button:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.handoff-button.primary {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.handoff-button.primary:hover:not(:disabled) {
  filter: brightness(1.08);
}

.handoff-button:disabled,
.handoff-link:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .handoff-backdrop {
    align-items: flex-end;
  }

  .handoff-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .handoff-title {
    font-size: 18px;
  }

  .handoff-subtitle,
  .handoff-error,
  .handoff-notice {
    font-size: 13px;
  }

  .handoff-close {
    width: 42px;
    height: 42px;
  }

  .handoff-text {
    font-size: 16px;
  }

  .handoff-button,
  .handoff-link {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 14px;
  }

  .handoff-button {
    flex: 1;
  }

  .handoff-spacer {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .handoff-progress-fill {
    animation: none;
    width: 40%;
  }
}
</style>
