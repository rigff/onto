<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { deleteGitBranch, type GitBranch } from "../../lib/modules/git-history";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import { forgetFolderSessions } from "../../lib/modules/session-manager";
import { removeWorktreeFolder } from "../../lib/modules/worktrees";
import Icon from "../ui/Icon.vue";

/** Удаление ветки: подтверждение, опция удалить и на remote, а если git
 *  отказывается из-за несмерженных коммитов - осознанное удаление с силой. */
const props = defineProps<{ cwd: string; branch: GitBranch }>();
const emit = defineEmits<{ close: []; deleted: [summary: string]; changed: [] }>();

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".git-branch-delete-confirm" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
});
onBeforeUnmount(() => disposeOverlay?.());

const busy = ref(false);
const error = ref<string | null>(null);
const forceAvailable = ref(false);
const deleteRemote = ref(false);
const removeWorktreeFirst = ref(true);

const worktreePath = computed(() =>
  props.branch.worktreePath && !props.branch.current ? props.branch.worktreePath : "",
);

const remoteName = computed(() => {
  const upstream = props.branch.upstream;
  const slash = upstream.indexOf("/");
  return slash > 0 ? upstream.slice(0, slash) : "";
});

const subtitle = computed(() => {
  const parts = [`Ветка ${props.branch.name} будет удалена из репозитория.`];
  if (worktreePath.value) {
    parts.push(
      `Она выбрана в worktree ${worktreePath.value}: чтобы удалить ветку, папку worktree нужно сначала убрать.`,
    );
  }
  if (props.branch.ahead > 0) {
    parts.push(`Впереди upstream ${props.branch.ahead}: без слияния git потребует удаление с силой.`);
  }
  return parts.join(" ");
});

function requestClose(): void {
  if (!busy.value) emit("close");
}

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    if (worktreePath.value && removeWorktreeFirst.value) {
      await removeWorktreeFolder(props.cwd, worktreePath.value);
      void forgetFolderSessions(worktreePath.value);
      emit("changed");
    }
    const options = {
      force: forceAvailable.value,
      remote: deleteRemote.value ? remoteName.value : undefined,
    };
    const summary = await deleteGitBranch(props.cwd, props.branch.name, options);
    emit("deleted", summary);
  } catch (caught) {
    const message = describeError(caught);
    error.value = message;
    // Ветка или worktree могли измениться частично: список веток стоит обновить.
    emit("changed");
    if (!forceAvailable.value && /несмерженные коммиты/.test(message)) {
      forceAvailable.value = true;
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="git-branch-delete-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="git-branch-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-branch-delete-title"
        @click.stop
      >
        <header class="git-branch-delete-header">
          <h2 id="git-branch-delete-title" class="git-branch-delete-title">Удалить ветку?</h2>
          <button
            class="git-branch-delete-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="busy ? 'Идет удаление: дождитесь конца' : 'Закрыть'"
            :disabled="busy"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <p class="git-branch-delete-subtitle">{{ subtitle }}</p>
        <label v-if="worktreePath" class="git-branch-delete-remote worktree">
          <input
            v-model="removeWorktreeFirst"
            type="checkbox"
            :disabled="busy"
            v-tooltip="busy ? 'Идет удаление: дождитесь конца' : null"
          />
          <span>
            Удалить и папку worktree <code>{{ worktreePath }}</code> (только без незакоммиченных
            правок)
          </span>
        </label>
        <label v-if="remoteName" class="git-branch-delete-remote">
          <input
            v-model="deleteRemote"
            type="checkbox"
            :disabled="busy"
            v-tooltip="busy ? 'Идет удаление: дождитесь конца' : null"
          />
          <span>Удалить также на remote {{ remoteName }}</span>
        </label>
        <p v-if="error" class="git-branch-delete-error" role="alert">{{ error }}</p>
        <div class="git-branch-delete-actions">
          <button
            class="git-branch-delete-cancel"
            type="button"
            :disabled="busy"
            v-tooltip="busy ? 'Идет удаление: дождитесь конца' : 'Не удалять ветку'"
            @click="requestClose"
          >
            Отмена
          </button>
          <button
            class="git-branch-delete-confirm"
            type="button"
            :disabled="busy"
            v-tooltip="busy ? 'Удаляю...' : forceAvailable ? 'Удалить ветку с силой (git branch -D)' : 'Удалить ветку (git branch -d)'"
            @click="submit"
          >
            {{ busy ? "Удаляю..." : forceAvailable ? "Удалить с силой" : "Удалить ветку" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.git-branch-delete-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.git-branch-delete-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 440px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.git-branch-delete-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.git-branch-delete-title {
  margin: 0;
  color: var(--text);
  font-size: 17px;
  font-weight: 600;
}

.git-branch-delete-subtitle {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.git-branch-delete-remote {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text-dim);
  font-size: 12px;
}

.git-branch-delete-remote.worktree {
  align-items: flex-start;
  line-height: 1.4;
}

.git-branch-delete-remote.worktree input {
  margin-top: 2px;
}

.git-branch-delete-remote code {
  font-family: var(--mono);
  font-size: 11px;
  word-break: break-all;
}

.git-branch-delete-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.git-branch-delete-close {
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

.git-branch-delete-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.git-branch-delete-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.git-branch-delete-cancel,
.git-branch-delete-confirm {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.git-branch-delete-cancel:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-branch-delete-confirm {
  border-color: var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
}

.git-branch-delete-confirm:hover:not(:disabled) {
  background: var(--danger);
  color: var(--on-accent);
}

.git-branch-delete-cancel:disabled,
.git-branch-delete-confirm:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .git-branch-delete-cancel,
  .git-branch-delete-confirm {
    min-height: 42px;
    font-size: 13px;
  }
}
</style>
