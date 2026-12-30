<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import {
  abortGitOperation,
  continueGitOperation,
  takeConflictSide,
} from "../../lib/modules/git-merge";
import type {
  GitChangedFile,
  GitOperationKind,
  GitWorkspaceStatus,
} from "../../lib/modules/session-git";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Незавершенная операция git (merge/rebase/cherry-pick/revert) или просто
 *  конфликтные файлы: выбор стороны для файла, продолжить или прервать. */
const props = defineProps<{ cwd: string; status: GitWorkspaceStatus; busy: boolean }>();
const emit = defineEmits<{ notice: [text: string, error: boolean]; changed: [] }>();

const OPERATION_TITLE: Record<GitOperationKind, string> = {
  merge: "Идет слияние (merge)",
  rebase: "Идет перебазирование (rebase)",
  "cherry-pick": "Идет cherry-pick",
  revert: "Идет отмена коммита (revert)",
};
const OPERATION_WORD: Record<GitOperationKind, string> = {
  merge: "слияние",
  rebase: "rebase",
  "cherry-pick": "cherry-pick",
  revert: "revert",
};

const running = ref<string | null>(null);
const confirmAbort = ref(false);

const conflicts = computed(() =>
  props.status.changes.filter((change) => change.kind === "conflict"),
);
const operation = computed(() => props.status.operation);
const visible = computed(() => operation.value !== null || conflicts.value.length > 0);
const locked = computed(() => props.busy || running.value !== null);
const title = computed(() =>
  operation.value ? OPERATION_TITLE[operation.value] : "Есть конфликтные файлы",
);
const canContinue = computed(
  () => operation.value !== null && conflicts.value.length === 0 && !locked.value,
);
const continueTitle = computed(() => {
  if (running.value === "continue") return "Продолжаю операцию...";
  if (running.value) return "Выполняется действие...";
  if (props.busy) return "Идет ход: дождитесь его конца";
  if (conflicts.value.length > 0) return "Сначала разрешите все конфликтные файлы: нажмите «Наша» или «Их»";
  if (!operation.value) return "Незавершенной операции нет";
  return `Продолжить операцию (git ${operation.value} --continue)`;
});

function lockNote(): string | null {
  if (props.busy) return "Идет ход: дождитесь его конца";
  if (running.value !== null) return "Выполняется действие...";
  return null;
}

function sideTip(side: "ours" | "theirs"): TooltipContent {
  const description =
    side === "ours"
      ? "Взять нашу версию (git checkout --ours) и отметить файл разрешенным"
      : "Взять их версию (git checkout --theirs) и отметить файл разрешенным";
  const note = lockNote();
  return note ? { description, note } : { description };
}

function abortTip(): TooltipContent {
  const description = operation.value
    ? `Прервать операцию и вернуть файлы (git ${operation.value} --abort)`
    : "Прервать операцию";
  if (confirmAbort.value) {
    return { description: "Прервать операцию", note: "Нажмите еще раз для подтверждения" };
  }
  const note = lockNote();
  return note ? { description, note } : { description };
}

watch(operation, () => {
  confirmAbort.value = false;
});

async function take(change: GitChangedFile, side: "ours" | "theirs"): Promise<void> {
  if (locked.value) return;
  running.value = `${change.path}:${side}`;
  try {
    const summary = await takeConflictSide(props.cwd, change.path, side);
    emit("notice", summary, false);
    emit("changed");
  } catch (caught) {
    emit("notice", describeError(caught), true);
  } finally {
    running.value = null;
  }
}

async function continueOperation(): Promise<void> {
  const kind = operation.value;
  if (!kind || !canContinue.value) return;
  running.value = "continue";
  try {
    const summary = await continueGitOperation(props.cwd, kind);
    emit("notice", summary, false);
    emit("changed");
  } catch (caught) {
    emit("notice", describeError(caught), true);
  } finally {
    running.value = null;
  }
}

async function abortOperation(): Promise<void> {
  const kind = operation.value;
  if (!kind || locked.value) return;
  if (!confirmAbort.value) {
    confirmAbort.value = true;
    return;
  }
  confirmAbort.value = false;
  running.value = "abort";
  try {
    const summary = await abortGitOperation(props.cwd, kind);
    emit("notice", summary, false);
    emit("changed");
  } catch (caught) {
    emit("notice", describeError(caught), true);
  } finally {
    running.value = null;
  }
}
</script>

<template>
  <section v-if="visible" class="git-conflict-panel" aria-label="Конфликты git">
    <div class="git-conflict-head">
      <Icon class="git-conflict-icon" name="alert" :size="13" />
      <span class="git-conflict-title">{{ title }}</span>
      <span v-if="conflicts.length > 0" class="git-conflict-count">
        конфликтов: {{ conflicts.length }}
      </span>
    </div>
    <ul v-if="conflicts.length > 0" class="git-conflict-files">
      <li v-for="change in conflicts" :key="change.path" class="git-conflict-file">
        <span class="git-conflict-path" v-tooltip="change.path">{{ change.path }}</span>
        <button
          class="git-conflict-side"
          type="button"
          :disabled="locked"
          v-tooltip="sideTip('ours')"
          @click="take(change, 'ours')"
        >
          Наша
        </button>
        <button
          class="git-conflict-side"
          type="button"
          :disabled="locked"
          v-tooltip="sideTip('theirs')"
          @click="take(change, 'theirs')"
        >
          Их
        </button>
      </li>
    </ul>
    <p v-if="operation === 'rebase' && conflicts.length > 0" class="git-conflict-hint">
      При rebase «Наша» - ветка, на которую перебазируют, «Их» - применяемый коммит.
    </p>
    <div v-if="operation" class="git-conflict-actions">
      <button
        class="git-conflict-abort"
        :class="{ confirm: confirmAbort }"
        type="button"
        :disabled="locked"
        v-tooltip="abortTip()"
        @click="abortOperation"
      >
        {{ confirmAbort ? "Точно прервать?" : `Прервать ${OPERATION_WORD[operation]}` }}
      </button>
      <button
        class="git-conflict-continue"
        type="button"
        :disabled="!canContinue"
        v-tooltip="continueTitle"
        @click="continueOperation"
      >
        {{ running === "continue" ? "Продолжаю..." : `Продолжить ${OPERATION_WORD[operation]}` }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.git-conflict-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--warning);
  border-radius: 8px;
  background: var(--warning-soft);
}

.git-conflict-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.git-conflict-icon {
  flex-shrink: 0;
  color: var(--warning);
}

.git-conflict-title {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.git-conflict-count {
  margin-left: auto;
  color: var(--warning);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.git-conflict-files {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  max-height: 120px;
  overflow-y: auto;
  list-style: none;
}

.git-conflict-file {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.git-conflict-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 11px;
}

.git-conflict-side {
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 11px;
}

.git-conflict-side:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--border-strong);
}

.git-conflict-hint {
  margin: 0;
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.35;
}

.git-conflict-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.git-conflict-abort,
.git-conflict-continue {
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.git-conflict-abort:hover:not(:disabled),
.git-conflict-abort.confirm {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

.git-conflict-continue {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--accent);
}

.git-conflict-continue:hover:not(:disabled) {
  border-color: var(--accent);
}

.git-conflict-abort:disabled,
.git-conflict-continue:disabled,
.git-conflict-side:disabled {
  opacity: 0.5;
}

@media (max-width: 720px) {
  .git-conflict-side,
  .git-conflict-abort,
  .git-conflict-continue {
    height: 42px;
    font-size: 13px;
  }
}
</style>
