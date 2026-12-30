<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { pullGitBranch, type GitPullStrategy } from "../../lib/modules/git-sync";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Ветка разошлась с remote: pull не может пройти fast-forward, поэтому
 *  пользователь выбирает, как объединить - merge или rebase. */
const props = defineProps<{
  cwd: string;
  ahead: number;
  behind: number;
  upstream: string;
}>();
const emit = defineEmits<{ close: []; finished: [summary: string] }>();

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".git-pull-merge" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
});
onBeforeUnmount(() => disposeOverlay?.());

const busy = ref<GitPullStrategy | null>(null);
const error = ref<string | null>(null);

function requestClose(): void {
  if (!busy.value) emit("close");
}

async function apply(strategy: GitPullStrategy): Promise<void> {
  if (busy.value) return;
  busy.value = strategy;
  error.value = null;
  try {
    const outcome = await pullGitBranch(props.cwd, strategy);
    emit("finished", outcome.kind === "done" ? outcome.summary : "Изменения получены");
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = null;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="git-pull-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="git-pull-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-pull-title"
        :aria-busy="Boolean(busy)"
        @click.stop
      >
        <header class="git-pull-header">
          <div>
            <h2 id="git-pull-title" class="git-pull-title">Ветка разошлась с remote</h2>
            <p class="git-pull-subtitle">
              {{ props.upstream }}: впереди {{ props.ahead }}, позади {{ props.behind }}. Обычный
              pull не пройдет fast-forward - выберите, как объединить изменения.
            </p>
          </div>
          <button
            class="git-pull-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            :disabled="Boolean(busy)"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <p v-if="error" class="git-pull-error" role="alert">{{ error }}</p>
        <div class="git-pull-actions">
          <button
            class="git-pull-cancel"
            type="button"
            :disabled="Boolean(busy)"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Закрыть без изменений'"
            @click="requestClose"
          >
            Отмена
          </button>
          <button
            class="git-pull-rebase"
            type="button"
            :disabled="Boolean(busy)"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Перебазировать локальные коммиты поверх remote (git pull --rebase)'"
            @click="apply('rebase')"
          >
            {{ busy === "rebase" ? "Перебазирую..." : "Перебазировать (rebase)" }}
          </button>
          <button
            class="git-pull-merge"
            type="button"
            :disabled="Boolean(busy)"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Слить изменения remote с локальными (git pull --no-rebase)'"
            @click="apply('merge')"
          >
            {{ busy === "merge" ? "Сливаю..." : "Слить (merge)" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.git-pull-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.git-pull-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 460px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.git-pull-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.git-pull-title {
  margin: 0;
  color: var(--text);
  font-size: 17px;
  font-weight: 600;
}

.git-pull-subtitle {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.git-pull-close {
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

.git-pull-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.git-pull-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.git-pull-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}

.git-pull-cancel,
.git-pull-rebase,
.git-pull-merge {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.git-pull-cancel:hover:not(:disabled),
.git-pull-rebase:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-pull-merge {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.git-pull-merge:hover:not(:disabled) {
  filter: brightness(1.08);
}

.git-pull-cancel:disabled,
.git-pull-rebase:disabled,
.git-pull-merge:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .git-pull-cancel,
  .git-pull-rebase,
  .git-pull-merge {
    min-height: 42px;
    font-size: 13px;
  }
}
</style>
