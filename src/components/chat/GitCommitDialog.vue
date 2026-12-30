<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import type { DiffLine, DiffStats } from "../../lib/modules/diff";
import { createGitTag, type GitCommit } from "../../lib/modules/git-history";
import {
  checkoutGitCommit,
  cherryPickGitCommit,
  createBranchAtCommit,
  resetGitToCommit,
  revertGitCommit,
} from "../../lib/modules/git-ops";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import DiffView from "./DiffView.vue";

/** Коммит из истории: diff и действия - ветка или тег от коммита,
 *  переключение (detached HEAD), revert, cherry-pick и reset --keep. */
const props = defineProps<{
  cwd: string;
  commit: GitCommit;
  lines: DiffLine[];
  stats: DiffStats;
  /** Идет ход: менять репозиторий сейчас нельзя. */
  busy: boolean;
}>();
const emit = defineEmits<{
  close: [];
  notice: [text: string, error: boolean];
  changed: [];
}>();

type CommitAction = "checkout" | "revert" | "cherry" | "reset";

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".git-commit-close" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
});
onBeforeUnmount(() => disposeOverlay?.());

const confirm = ref<CommitAction | null>(null);
const running = ref<CommitAction | "branch" | "tag" | null>(null);
const error = ref<string | null>(null);
const branchOpen = ref(false);
const branchName = ref("");
const tagOpen = ref(false);
const tagName = ref("");

const locked = computed(() => props.busy || running.value !== null);
const saved = computed(() => Boolean(props.commit.head));

function actionLabel(kind: CommitAction): string {
  if (running.value === kind) return "Выполняю...";
  if (confirm.value === kind) return "Точно выполнить?";
  switch (kind) {
    case "checkout":
      return "Переключиться на коммит";
    case "revert":
      return "Отменить коммит (revert)";
    case "cherry":
      return "Cherry-pick";
    case "reset":
      return "Сбросить ветку сюда";
  }
}

function lockNote(): string | null {
  if (props.busy) return "Идет ход: дождитесь его конца";
  if (running.value !== null) return "Выполняется действие...";
  return null;
}

function actionTip(kind: CommitAction, description: string): TooltipContent {
  if (kind === "reset" && saved.value) {
    return { description: "Сбросить ветку сюда", note: "Это вершина текущей ветки: сбрасывать некуда" };
  }
  const note = lockNote();
  if (note) return { description, note };
  if (confirm.value === kind) return { description, note: "Нажмите еще раз для подтверждения" };
  return { description };
}

function toggleTip(kind: "branch" | "tag"): TooltipContent {
  const description = kind === "branch" ? "Создать ветку от этого коммита и переключиться" : "Поставить тег на этом коммите";
  const note = lockNote();
  return note ? { description, note } : { description };
}

function formButtonTip(value: string, kind: "branch" | "tag"): string {
  if (props.busy) return "Идет ход: дождитесь его конца";
  if (running.value !== null) return "Выполняется действие...";
  if (!value.trim()) return kind === "branch" ? "Введите имя ветки" : "Введите имя тега";
  return kind === "branch" ? "Создать ветку от коммита" : "Поставить тег на коммит";
}

function requestClose(): void {
  if (running.value === null) emit("close");
}

function finish(summary: string): void {
  emit("notice", summary, false);
  emit("changed");
  emit("close");
}

async function runAction(kind: CommitAction): Promise<void> {
  if (locked.value) return;
  if (confirm.value !== kind) {
    confirm.value = kind;
    return;
  }
  confirm.value = null;
  running.value = kind;
  error.value = null;
  try {
    const hash = props.commit.hash;
    const summary =
      kind === "checkout"
        ? await checkoutGitCommit(props.cwd, hash)
        : kind === "revert"
          ? await revertGitCommit(props.cwd, hash)
          : kind === "cherry"
            ? await cherryPickGitCommit(props.cwd, hash)
            : await resetGitToCommit(props.cwd, hash);
    finish(summary);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    running.value = null;
  }
}

async function createBranch(): Promise<void> {
  const name = branchName.value.trim();
  if (!name || locked.value) return;
  running.value = "branch";
  error.value = null;
  try {
    finish(await createBranchAtCommit(props.cwd, name, props.commit.hash));
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    running.value = null;
  }
}

async function createTag(): Promise<void> {
  const name = tagName.value.trim();
  if (!name || locked.value) return;
  running.value = "tag";
  error.value = null;
  try {
    finish(await createGitTag(props.cwd, props.commit.hash, name));
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    running.value = null;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="git-commit-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="git-commit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-commit-title"
        @click.stop
      >
        <header class="git-commit-header">
          <div class="git-commit-heading">
            <h2 id="git-commit-title" class="git-commit-title" v-tooltip="commit.hash">
              {{ commit.shortHash }} · {{ commit.subject }}
            </h2>
            <p class="git-commit-meta">
              {{ commit.author }} · {{ commit.date }} ·
              <span class="git-commit-add">+{{ stats.added }}</span>
              <span class="git-commit-del">-{{ stats.removed }}</span>
            </p>
          </div>
          <button
            class="git-commit-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="running !== null ? 'Выполняется действие: дождитесь конца' : 'Закрыть'"
            :disabled="running !== null"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <div class="git-commit-actions" role="group" aria-label="Действия с коммитом">
          <button
            class="git-commit-action"
            :class="{ confirm: confirm === 'checkout' }"
            type="button"
            :disabled="locked"
            v-tooltip="actionTip('checkout', 'Открепить HEAD на этом коммите (git switch --detach)')"
            @click="runAction('checkout')"
          >
            {{ actionLabel("checkout") }}
          </button>
          <button
            class="git-commit-action"
            :class="{ confirm: confirm === 'revert' }"
            type="button"
            :disabled="locked"
            v-tooltip="actionTip('revert', 'Создать коммит, отменяющий этот (git revert)')"
            @click="runAction('revert')"
          >
            {{ actionLabel("revert") }}
          </button>
          <button
            class="git-commit-action"
            :class="{ confirm: confirm === 'cherry' }"
            type="button"
            :disabled="locked"
            v-tooltip="actionTip('cherry', 'Применить изменения коммита в текущей ветке (git cherry-pick)')"
            @click="runAction('cherry')"
          >
            {{ actionLabel("cherry") }}
          </button>
          <button
            class="git-commit-action danger"
            :class="{ confirm: confirm === 'reset' }"
            type="button"
            :disabled="locked || saved"
            v-tooltip="actionTip('reset', 'Переместить текущую ветку на коммит (git reset --keep)')"
            @click="runAction('reset')"
          >
            {{ actionLabel("reset") }}
          </button>
          <span class="git-commit-actions-spacer" />
          <button
            class="git-commit-action"
            type="button"
            :disabled="locked"
            v-tooltip="toggleTip('branch')"
            @click="branchOpen = !branchOpen; tagOpen = false"
          >
            Ветка отсюда
          </button>
          <button
            class="git-commit-action"
            type="button"
            :disabled="locked"
            v-tooltip="toggleTip('tag')"
            @click="tagOpen = !tagOpen; branchOpen = false"
          >
            Тег
          </button>
        </div>

        <form v-if="branchOpen" class="git-commit-form" @submit.prevent="createBranch">
          <input
            v-model="branchName"
            class="git-commit-input"
            type="text"
            placeholder="Имя новой ветки"
            aria-label="Имя новой ветки от коммита"
            autocomplete="off"
            spellcheck="false"
            :disabled="locked"
            v-tooltip="lockNote()"
          />
          <button
            class="git-commit-form-btn"
            type="submit"
            :disabled="locked || !branchName.trim()"
            v-tooltip="formButtonTip(branchName, 'branch')"
          >
            Создать ветку
          </button>
        </form>
        <form v-if="tagOpen" class="git-commit-form" @submit.prevent="createTag">
          <input
            v-model="tagName"
            class="git-commit-input"
            type="text"
            placeholder="Имя тега"
            aria-label="Имя тега на коммите"
            autocomplete="off"
            spellcheck="false"
            :disabled="locked"
            v-tooltip="lockNote()"
          />
          <button
            class="git-commit-form-btn"
            type="submit"
            :disabled="locked || !tagName.trim()"
            v-tooltip="formButtonTip(tagName, 'tag')"
          >
            Поставить тег
          </button>
        </form>

        <p v-if="error" class="git-commit-error" role="alert">{{ error }}</p>
        <p v-if="busy" class="git-commit-state">Идет ход: действия с коммитами доступны после его конца</p>
        <div class="git-commit-body">
          <DiffView v-if="lines.length > 0" :lines="lines" :file-path="commit.shortHash" hide-path />
          <p v-else class="git-commit-state">В коммите нет построчных изменений</p>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.git-commit-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.git-commit-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(860px, calc(var(--viewport-w, 100vw) - 40px));
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  padding: 14px 16px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.git-commit-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.git-commit-heading {
  min-width: 0;
}

.git-commit-title {
  margin: 0;
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.git-commit-meta {
  margin: 3px 0 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.git-commit-add {
  color: var(--green);
}

.git-commit-del {
  color: var(--danger);
}

.git-commit-close {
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

.git-commit-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.git-commit-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.git-commit-actions-spacer {
  flex: 1;
}

.git-commit-action {
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-commit-action:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-commit-action.danger:hover:not(:disabled),
.git-commit-action.confirm {
  color: var(--danger);
  background: var(--danger-soft);
  border-color: var(--danger);
}

.git-commit-action:disabled {
  opacity: 0.45;
}

.git-commit-form {
  display: flex;
  gap: 6px;
}

.git-commit-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.git-commit-input:focus {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.git-commit-form-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--accent-border);
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  white-space: nowrap;
}

.git-commit-form-btn:disabled {
  opacity: 0.55;
}

.git-commit-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.git-commit-state {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
}

.git-commit-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.git-commit-body :deep(.diff-lines) {
  max-height: none;
}

@media (max-width: 720px) {
  .git-commit-backdrop {
    align-items: flex-end;
  }

  .git-commit-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .git-commit-action {
    height: 42px;
    padding: 0 12px;
    font-size: 13px;
  }

  .git-commit-input,
  .git-commit-form-btn {
    height: 42px;
    font-size: 13px;
  }
}
</style>
