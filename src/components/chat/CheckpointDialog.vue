<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import {
  listCheckpoints,
  loadRestorePlan,
  restoreCheckpoint,
  type CheckpointInfo,
  type RestoreOutcome,
  type RestorePlan,
  type RestoreScope,
} from "../../lib/api/checkpoints";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import {
  checkpointFilesLabel,
  checkpointKindLabel,
  formatCheckpointTime,
  restoreActionLabel,
} from "../../lib/modules/checkpoint-format";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import CheckpointList from "./CheckpointList.vue";

/** Откат файлов папки сессии к точке отката: список точек сессии, что
 *  изменится в файлах, предупреждение о поздних правках и сам откат. */
const props = defineProps<{ tab: SessionTab; checkpointId: string }>();
const emit = defineEmits<{
  close: [];
  restored: [outcome: RestoreOutcome, checkpointTime: string];
}>();

const dialogElement = ref<HTMLElement | null>(null);
/** Трап включаем после первой загрузки плана и списка: к этому моменту
 *  выбранная строка списка уже есть в DOM и получает начальный фокус. */
const trapReady = ref(false);
useFocusTrap(dialogElement, {
  initialSelector: ".checkpoint-list-item.selected",
  active: trapReady,
});
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  void Promise.all([loadPlan(selectedId.value), loadCheckpoints()]).finally(() => {
    trapReady.value = true;
  });
});
onBeforeUnmount(() => disposeOverlay?.());

const checkpoints = ref<CheckpointInfo[]>([]);
const selectedId = ref(props.checkpointId);
const plan = ref<RestorePlan | null>(null);
const loading = ref(true);
const restoring = ref(false);
const riskConfirmed = ref(false);
const error = ref<string | null>(null);
/** Что откатить: весь каталог к снимку или только файлы этого хода. */
const scope = ref<RestoreScope>("all");

const selectedInfo = computed(
  () =>
    checkpoints.value.find((item) => item.id === selectedId.value) ??
    plan.value?.checkpoint ??
    null,
);
const listItems = computed(() => {
  if (checkpoints.value.length > 0) return checkpoints.value;
  return plan.value ? [plan.value.checkpoint] : [];
});
const needsRiskConfirm = computed(() => {
  const current = plan.value;
  if (!current) return false;
  return current.conflicts.length > 0 || !current.hasPostSnapshot;
});
const canRestore = computed(() => {
  if (!plan.value || loading.value || restoring.value || props.tab.busy) return false;
  if (plan.value.files.length === 0) return false;
  return !needsRiskConfirm.value || riskConfirmed.value;
});
const scopeAvailable = computed(() => plan.value?.canRestoreTurn === true);
const subtitleText = computed(() => {
  const info = selectedInfo.value;
  if (!info) return "";
  if (scope.value === "turn") {
    return "Вернутся только файлы, которые изменил этот ход (по снимку «после хода»); правки следующих ходов в других файлах останутся. Черновик, очередь сообщений и история чата не изменятся.";
  }
  const time = formatCheckpointTime(info.createdAtMs);
  const tail =
    info.kind === "pre" ? " Правки после этого хода, включая следующие ходы, тоже откатятся." : "";
  return `Файлы папки вернутся к состоянию на ${time} (${checkpointKindLabel(info.kind)}).${tail} Черновик, очередь сообщений и история чата не изменятся.`;
});
const emptyText = computed(() =>
  scope.value === "turn"
    ? "Файлы этого хода уже совпадают со снимком до хода: откатывать нечего. Выберите другую точку в списке ниже или закройте окно."
    : "С момента снимка файлы не менялись, откатывать нечего. Выберите другую точку в списке ниже или закройте окно.",
);
const riskDescription = computed(() => {
  const current = plan.value;
  if (!current) return "";
  if (current.conflicts.length > 0) {
    return `Эти файлы менялись и после этого хода (следующими ходами или вручную). Откат вернет и их к состоянию снимка (${checkpointFilesLabel(current.conflicts.length)}).`;
  }
  return "Снимок после хода не сохранился: откат вернет и правки, сделанные после хода, включая следующие ходы.";
});
const riskConfirmLabel = computed(() =>
  (plan.value?.conflicts.length ?? 0) > 0
    ? "Вернуть и эти файлы"
    : "Понимаю, правки после снимка тоже вернутся",
);
const submitHint = computed(() => {
  if (loading.value || restoring.value || !plan.value) return "";
  if (props.tab.busy) return "Идет ход: дождитесь его конца";
  if (needsRiskConfirm.value && !riskConfirmed.value) {
    return "Сначала подтвердите, что поздние правки тоже вернутся";
  }
  return "";
});

async function loadCheckpoints(): Promise<void> {
  try {
    checkpoints.value = await listCheckpoints(props.tab.cwd, props.tab.id);
  } catch (caught) {
    console.warn("[onto] Не удалось прочитать список точек отката:", caught);
  }
}

/** Номер последнего запроса плана: быстрый выбор строк не показывает
 *  опоздавший ответ от предыдущей. */
let planRequest = 0;

async function loadPlan(id: string): Promise<void> {
  const token = ++planRequest;
  loading.value = true;
  error.value = null;
  riskConfirmed.value = false;
  try {
    const loaded = await loadRestorePlan(props.tab.cwd, id, scope.value);
    if (token !== planRequest) return;
    plan.value = loaded;
  } catch (caught) {
    if (token !== planRequest) return;
    if (scope.value === "turn") {
      // Снимок после хода или перед откатом: к ним доступен только весь каталог.
      scope.value = "all";
      await loadPlan(id);
      return;
    }
    plan.value = null;
    error.value = describeError(caught);
  } finally {
    if (token === planRequest) loading.value = false;
  }
}

watch(selectedId, (id) => {
  if (id) void loadPlan(id);
});

function selectCheckpoint(id: string): void {
  if (restoring.value || id === selectedId.value) return;
  selectedId.value = id;
}

/** Переключает, что откатывать: весь каталог к снимку или только файлы хода. */
function setScope(next: RestoreScope): void {
  if (restoring.value || next === scope.value) return;
  scope.value = next;
  void loadPlan(selectedId.value);
}

function requestClose(): void {
  if (!restoring.value) emit("close");
}

function retry(): void {
  void loadPlan(selectedId.value);
  if (checkpoints.value.length === 0) void loadCheckpoints();
}

async function submit(): Promise<void> {
  if (!canRestore.value || !plan.value) return;
  restoring.value = true;
  error.value = null;
  try {
    const target = plan.value.checkpoint;
    const outcome = await restoreCheckpoint(
      props.tab.cwd,
      target.id,
      needsRiskConfirm.value,
      scope.value,
    );
    if (!outcome.done) {
      // Файлы изменились между показом плана и откатом: показываем свежий план.
      await loadPlan(target.id);
      error.value = "Файлы успели измениться. Проверьте список и подтвердите откат еще раз.";
      return;
    }
    emit("restored", outcome, formatCheckpointTime(target.createdAtMs));
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    restoring.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="checkpoint-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="checkpoint-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkpoint-dialog-title"
        :aria-busy="loading || restoring"
        @click.stop
      >
        <header class="checkpoint-header">
          <div class="checkpoint-heading">
            <h2 id="checkpoint-dialog-title" class="checkpoint-title">Откат хода</h2>
            <p v-if="selectedInfo" class="checkpoint-subtitle">{{ subtitleText }}</p>
          </div>
          <button
            class="checkpoint-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="restoring ? 'Идет откат файлов: дождитесь конца' : 'Закрыть'"
            :disabled="restoring"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <div v-if="scopeAvailable" class="checkpoint-scope" role="radiogroup" aria-label="Что откатить">
          <button
            class="checkpoint-scope-option"
            :class="{ active: scope === 'all' }"
            type="button"
            role="radio"
            :aria-checked="scope === 'all'"
            :disabled="restoring"
            v-tooltip="restoring ? 'Идет откат файлов: дождитесь конца' : 'Вернуть весь каталог к состоянию снимка'"
            @click="setScope('all')"
          >
            Весь каталог до хода
          </button>
          <button
            class="checkpoint-scope-option"
            :class="{ active: scope === 'turn' }"
            type="button"
            role="radio"
            :aria-checked="scope === 'turn'"
            :disabled="restoring"
            v-tooltip="restoring ? 'Идет откат файлов: дождитесь конца' : 'Вернуть только файлы, измененные этим ходом'"
            @click="setScope('turn')"
          >
            Только этот ход
          </button>
        </div>

        <p v-if="loading" class="checkpoint-status" role="status">
          <Icon class="checkpoint-spinner row-icon" name="asterisk" :size="12" />
          Сравниваю файлы с текущими…
        </p>
        <p v-else-if="plan && plan.files.length === 0" class="checkpoint-empty">{{ emptyText }}</p>
        <section v-else-if="plan" class="checkpoint-files" aria-label="Что изменится при откате">
          <p class="checkpoint-section-label">
            Что изменится: {{ checkpointFilesLabel(plan.files.length) }}
          </p>
          <ul class="checkpoint-file-list">
            <li v-for="step in plan.files" :key="step.path" class="checkpoint-file">
              <span class="checkpoint-file-path" v-tooltip="step.path">{{ step.path }}</span>
              <span
                class="checkpoint-file-action"
                :class="step.action === 'remove' ? 'change-kind-deleted' : 'change-kind-modified'"
              >
                {{ restoreActionLabel(step.action) }}
              </span>
            </li>
          </ul>
        </section>

        <div v-if="!loading && plan && needsRiskConfirm" class="checkpoint-risk" role="note">
          <p class="checkpoint-risk-text">{{ riskDescription }}</p>
          <ul v-if="plan.conflicts.length > 0" class="checkpoint-risk-list">
            <li
              v-for="step in plan.conflicts"
              :key="step.path"
              class="checkpoint-risk-path"
              v-tooltip="step.path"
            >
              {{ step.path }}
            </li>
          </ul>
          <label class="checkpoint-risk-confirm">
            <input v-model="riskConfirmed" type="checkbox" :disabled="restoring" />
            <span>{{ riskConfirmLabel }}</span>
          </label>
        </div>

        <p v-if="!loading && plan && tab.busy" class="checkpoint-note">
          Идет ход: дождитесь его конца, чтобы откатить файлы.
        </p>
        <p v-if="error" class="checkpoint-error" role="alert">{{ error }}</p>

        <section v-if="listItems.length > 0" class="checkpoint-history" aria-label="Точки отката">
          <p class="checkpoint-section-label">Точки отката сессии</p>
          <CheckpointList :items="listItems" :selected-id="selectedId" @select="selectCheckpoint" />
        </section>

        <div class="checkpoint-actions">
          <button
            v-if="error"
            class="checkpoint-retry"
            type="button"
            :disabled="loading || restoring"
            v-tooltip="restoring ? 'Идет откат файлов: дождитесь конца' : loading ? 'Загружаю данные отката...' : 'Повторить загрузку'"
            @click="retry"
          >
            Повторить
          </button>
          <button
            class="checkpoint-cancel"
            type="button"
            :disabled="restoring"
            v-tooltip="restoring ? 'Идет откат файлов: дождитесь конца' : 'Закрыть без отката'"
            @click="requestClose"
          >
            Отмена
          </button>
          <button
            v-if="plan && plan.files.length > 0"
            class="checkpoint-submit"
            type="button"
            v-tooltip="submitHint"
            :disabled="!canRestore"
            @click="submit"
          >
            {{ restoring ? "Откатываю…" : "Откатить файлы" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.checkpoint-backdrop {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.checkpoint-dialog {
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

.checkpoint-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.checkpoint-heading {
  min-width: 0;
}

.checkpoint-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.checkpoint-subtitle {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.checkpoint-close {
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
  transition:
    color 0.12s ease,
    background-color 0.12s ease;
}

.checkpoint-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.checkpoint-close:disabled {
  opacity: 0.45;
}

.checkpoint-status,
.checkpoint-empty {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.checkpoint-status {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-faint);
}

.checkpoint-spinner {
  animation: checkpoint-spin 1.5s linear infinite;
}

@keyframes checkpoint-spin {
  to {
    transform: rotate(360deg);
  }
}

.checkpoint-section-label {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.checkpoint-scope {
  display: inline-flex;
  align-self: flex-start;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-high);
}

.checkpoint-scope-option {
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.checkpoint-scope-option:hover:not(:disabled) {
  color: var(--text);
}

.checkpoint-scope-option.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.checkpoint-scope-option:disabled {
  opacity: 0.55;
}

.checkpoint-files {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.checkpoint-file-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 6px 8px;
  max-height: 168px;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.checkpoint-file {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
}

.checkpoint-file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.checkpoint-file-action {
  flex-shrink: 0;
  font-family: var(--font);
  font-size: 11px;
  font-weight: 500;
}

.checkpoint-risk {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--warning);
  border-radius: 8px;
  background: var(--warning-soft);
}

.checkpoint-risk-text {
  margin: 0;
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
}

.checkpoint-risk-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 0;
  max-height: 88px;
  overflow-y: auto;
  list-style: none;
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.checkpoint-risk-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.checkpoint-risk-confirm {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
}

.checkpoint-risk-confirm input {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--accent);
}

.checkpoint-note {
  margin: 0;
  color: var(--warning);
  font-size: 12px;
}

.checkpoint-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}

.checkpoint-history {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.checkpoint-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}

.checkpoint-retry,
.checkpoint-cancel {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
}

.checkpoint-retry:hover:not(:disabled),
.checkpoint-cancel:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.checkpoint-submit {
  padding: 7px 16px;
  border: 1px solid var(--accent-fill);
  border-radius: 6px;
  background: var(--accent-fill);
  color: var(--on-accent);
}

.checkpoint-submit:hover:not(:disabled) {
  filter: brightness(1.08);
}

.checkpoint-submit:disabled,
.checkpoint-cancel:disabled,
.checkpoint-retry:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .checkpoint-backdrop {
    align-items: flex-end;
  }

  .checkpoint-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .checkpoint-title {
    font-size: 18px;
  }

  .checkpoint-subtitle,
  .checkpoint-status,
  .checkpoint-empty,
  .checkpoint-section-label,
  .checkpoint-risk-text,
  .checkpoint-risk-confirm,
  .checkpoint-note,
  .checkpoint-error {
    font-size: 13px;
  }

  .checkpoint-close {
    width: 42px;
    height: 42px;
  }

  .checkpoint-scope {
    align-self: stretch;
  }

  .checkpoint-scope-option {
    flex: 1;
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
    border-radius: 10px;
  }

  .checkpoint-file {
    font-size: 13px;
    min-height: 24px;
  }

  .checkpoint-risk-confirm {
    min-height: 42px;
  }

  .checkpoint-risk-confirm input {
    width: 18px;
    height: 18px;
  }

  .checkpoint-actions {
    gap: 10px;
  }

  .checkpoint-retry,
  .checkpoint-cancel,
  .checkpoint-submit {
    flex: 1;
    min-height: 44px;
    padding: 10px 14px;
    font-size: 14px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .checkpoint-spinner {
    animation: none;
  }
}
</style>
