<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import {
  mergeBlockReason,
  mergeWorktree,
  readWorktreeStatus,
  removeBlockReason,
  removeWorktree,
  type WorktreeRecord,
  type WorktreeStatus,
} from "../../lib/modules/worktrees";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

/** Завершение работы в worktree: слить ветку в базовую, удалить папку.
 *  Несохраненные правки и чужие изменения в основной папке блокируют
 *  действия с объяснением причины. */
const props = defineProps<{ tab: SessionTab; record: WorktreeRecord | null }>();
const emit = defineEmits<{ close: []; removed: [message: string] }>();

const record = computed(() => props.record);
const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".worktree-close" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  void loadStatus();
});
onBeforeUnmount(() => disposeOverlay?.());

const status = ref<WorktreeStatus | null>(null);
const loading = ref(true);
const busy = ref<"merge" | "remove" | null>(null);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const confirmRemove = ref(false);

const mergeReason = computed(() =>
  record.value && status.value ? mergeBlockReason(record.value, status.value) : "Сессия не в worktree",
);
const removeReason = computed(() =>
  record.value && status.value ? removeBlockReason(record.value, status.value) : "Сессия не в worktree",
);
const canMerge = computed(() => !busy.value && !loading.value && mergeReason.value === null);
const canRemove = computed(
  () => !busy.value && !loading.value && Boolean(record.value) && removeReason.value === null,
);
/** Куда сольется ветка: записанная базовая, иначе ветка основной папки. */
const mergeTarget = computed(
  () => record.value?.baseBranch || status.value?.repoBranch || "основную ветку",
);

async function loadStatus(): Promise<void> {
  if (!record.value) return;
  loading.value = true;
  try {
    status.value = await readWorktreeStatus(record.value);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    loading.value = false;
  }
}

async function merge(): Promise<void> {
  if (!record.value || !canMerge.value) return;
  busy.value = "merge";
  error.value = null;
  notice.value = null;
  try {
    notice.value = await mergeWorktree(record.value);
    await loadStatus();
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = null;
  }
}

async function remove(): Promise<void> {
  const target = record.value;
  if (!target || !canRemove.value) return;
  if (!confirmRemove.value) {
    confirmRemove.value = true;
    return;
  }
  confirmRemove.value = false;
  busy.value = "remove";
  error.value = null;
  notice.value = null;
  try {
    const message = await removeWorktree(target);
    // Запись уже удалена: диалог остается смонтированным, пока родитель не
    // получит событие и не закроет вкладку.
    emit("removed", message);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = null;
  }
}

function requestClose(): void {
  if (!busy.value) emit("close");
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="worktree-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="worktree-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="worktree-dialog-title"
        :aria-busy="loading || Boolean(busy)"
        @click.stop
      >
        <header class="worktree-header">
          <div class="worktree-heading">
            <h2 id="worktree-dialog-title" class="worktree-title">Worktree сессии</h2>
            <p class="worktree-subtitle">
              Сессия работает в отдельной папке и ветке: основная папка не меняется. Здесь ветку
              можно слить обратно и убрать папку.
            </p>
          </div>
          <button
            class="worktree-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="busy ? 'Идет операция с worktree: дождитесь конца' : 'Закрыть'"
            :disabled="Boolean(busy)"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <dl v-if="record" class="worktree-facts">
          <div class="fact">
            <dt>Ветка worktree</dt>
            <dd class="mono">{{ record.branch }}</dd>
          </div>
          <div class="fact">
            <dt>Базовая ветка</dt>
            <dd class="mono">{{ record.baseBranch || "ветка основной папки" }}</dd>
          </div>
          <div class="fact">
            <dt>Папка</dt>
            <dd class="mono" v-tooltip="record.path">{{ record.path }}</dd>
          </div>
        </dl>

        <p v-if="loading" class="worktree-state" role="status">
          <Icon class="worktree-spinner row-icon" name="asterisk" :size="12" />
          Проверяю состояние worktree…
        </p>
        <div v-else-if="status" class="worktree-status">
          <span class="status-chip" :class="{ warn: status.dirtyCount > 0 }">
            {{ status.dirtyCount > 0 ? `правок в worktree: ${status.dirtyCount}` : "worktree чистый" }}
          </span>
          <span class="status-chip" :class="{ ok: status.aheadCount > 0 }">
            коммитов впереди {{ mergeTarget }}: {{ status.aheadCount }}
          </span>
          <span class="status-chip" :class="{ warn: status.repoDirtyCount > 0 }">
            основная папка: {{ status.repoBranch || "без ветки" }}<template v-if="status.repoDirtyCount > 0">, правок {{ status.repoDirtyCount }}</template>
          </span>
        </div>
        <p v-if="!loading && status && !status.pathExists" class="worktree-warning" role="status">
          Папка worktree не найдена: возможно, ее удалили вручную. Запись можно убрать.
        </p>
        <p
          v-if="!loading && status && status.pathExists && record && status.actualBranch !== record.branch"
          class="worktree-warning"
          role="status"
        >
          В папке worktree сейчас ветка {{ status.actualBranch || "не выбрана" }} вместо
          {{ record.branch }}: слияние и удаление недоступны, пока не вернете ветку worktree.
        </p>

        <p v-if="notice" class="worktree-notice" role="status">{{ notice }}</p>
        <p v-if="error" class="worktree-error" role="alert">{{ error }}</p>

        <div class="worktree-actions">
          <button
            class="worktree-cancel"
            type="button"
            :disabled="Boolean(busy)"
            v-tooltip="busy ? 'Идет операция с worktree: дождитесь конца' : 'Закрыть окно'"
            @click="requestClose"
          >
            Закрыть
          </button>
          <button
            class="worktree-remove"
            :class="{ confirm: confirmRemove }"
            type="button"
            v-tooltip="removeReason ?? 'Удалить папку worktree; ветка удалится, только если она слита'"
            :disabled="!canRemove"
            @click="remove"
          >
            {{ busy === "remove" ? "Удаляю…" : confirmRemove ? "Точно удалить?" : "Удалить worktree" }}
          </button>
          <button
            class="worktree-merge"
            type="button"
            v-tooltip="mergeReason ?? `Влить коммиты ветки в ${mergeTarget}`"
            :disabled="!canMerge"
            @click="merge"
          >
            {{ busy === "merge" ? "Сливаю…" : `Слить в ${mergeTarget}` }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.worktree-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.worktree-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 520px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.worktree-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.worktree-heading {
  min-width: 0;
}

.worktree-title {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.worktree-subtitle {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.worktree-close {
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

.worktree-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.worktree-facts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
}

.fact {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}

.fact dt {
  flex-shrink: 0;
  color: var(--text-faint);
}

.fact dd {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  text-align: right;
}

.fact dd.mono {
  font-family: var(--mono);
  font-size: 12px;
}

.worktree-state {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
}

.worktree-spinner {
  animation: worktree-spin 1.5s linear infinite;
}

@keyframes worktree-spin {
  to {
    transform: rotate(360deg);
  }
}

.worktree-status {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.status-chip {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.status-chip.warn {
  border-color: var(--warning);
  background: var(--warning-soft);
  color: var(--text);
}

.status-chip.ok {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--text);
}

.worktree-warning {
  margin: 0;
  color: var(--warning);
  font-size: 12px;
  line-height: 1.4;
}

.worktree-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
  line-height: 1.4;
}

.worktree-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}

.worktree-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 6px;
}

.worktree-cancel {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
}

.worktree-remove {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
}

.worktree-remove:hover:not(:disabled),
.worktree-remove.confirm {
  border-color: var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
}

.worktree-merge {
  padding: 7px 16px;
  border: 1px solid var(--accent-fill);
  border-radius: 6px;
  background: var(--accent-fill);
  color: var(--on-accent);
}

.worktree-merge:hover:not(:disabled) {
  filter: brightness(1.08);
}

.worktree-cancel:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.worktree-merge:disabled,
.worktree-remove:disabled,
.worktree-cancel:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .worktree-backdrop {
    align-items: flex-end;
  }

  .worktree-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .worktree-title {
    font-size: 18px;
  }

  .worktree-subtitle,
  .worktree-warning,
  .worktree-notice,
  .worktree-error,
  .worktree-state,
  .status-chip {
    font-size: 13px;
  }

  .worktree-close {
    width: 42px;
    height: 42px;
  }

  .worktree-actions {
    gap: 10px;
  }

  .worktree-cancel,
  .worktree-remove,
  .worktree-merge {
    flex: 1;
    min-height: 44px;
    padding: 10px 12px;
    font-size: 14px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .worktree-spinner {
    animation: none;
  }
}
</style>
