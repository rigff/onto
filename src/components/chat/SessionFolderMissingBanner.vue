<script setup lang="ts">
import { computed, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { markWorktreeRemoved } from "../../lib/modules/removed-worktrees";
import { isFolderMissing, refreshFolderExists } from "../../lib/modules/session-folder";
import { forgetFolderSessions, refreshRecentSessions } from "../../lib/modules/session-manager";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import { dropWorktreeRecord, restoreWorktreeFolder, worktreeFor } from "../../lib/modules/worktrees";
import Icon from "../ui/Icon.vue";

/** Папка сессии пропала с диска (worktree убрали снаружи или вручную):
 *  история читается, но продолжить нельзя. Баннер предлагает восстановить
 *  worktree из ветки или убрать сессии удаленной папки из списка. */
const props = defineProps<{ cwd: string }>();

const missing = computed(() => isFolderMissing(props.cwd));
const record = computed(() => worktreeFor(props.cwd));
const restoreAvailable = computed(() => Boolean(record.value?.repoRoot && record.value.branch));
const busy = ref<"restore" | "forget" | null>(null);
const error = ref<string | null>(null);
const confirmForget = ref(false);

const restoreTip = computed<TooltipContent>(() => ({
  description: `Пересоздать папку worktree из ветки ${record.value?.branch ?? ""} (git worktree add)`,
  note: "Коммиты ветки не тронуты; сессия продолжится как раньше",
}));
const forgetTip = computed<TooltipContent>(() =>
  confirmForget.value
    ? {
        description: "Убрать сессии папки из списка",
        note: "Нажмите еще раз: вкладки закроются, транскрипты останутся на диске",
      }
    : {
        description: "Убрать сессии этой папки из списка и закрыть их вкладки",
        lines: ["Транскрипты остаются на диске", "Запись worktree будет забыта"],
      },
);

async function restore(): Promise<void> {
  const target = record.value;
  if (!target || busy.value) return;
  busy.value = "restore";
  error.value = null;
  try {
    await restoreWorktreeFolder(target);
    await refreshFolderExists(props.cwd);
    void refreshRecentSessions();
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = null;
  }
}

async function forget(): Promise<void> {
  if (busy.value) return;
  if (!confirmForget.value) {
    confirmForget.value = true;
    return;
  }
  confirmForget.value = false;
  busy.value = "forget";
  error.value = null;
  try {
    markWorktreeRemoved(props.cwd);
    dropWorktreeRecord(props.cwd);
    await forgetFolderSessions(props.cwd);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = null;
  }
}
</script>

<template>
  <section v-if="missing" class="folder-missing" role="status">
    <div class="folder-missing-text">
      <p class="folder-missing-title">
        <Icon class="folder-missing-icon" name="alert" :size="13" />
        Папка сессии не найдена
      </p>
      <p class="folder-missing-desc">
        Возможно, папку или worktree удалили вне Onto. История сохранилась: её можно читать,
        но продолжить ход нельзя - процессу негде запуститься.
        <template v-if="restoreAvailable">
          Ветка {{ record?.branch }} на месте, worktree можно восстановить.
        </template>
      </p>
      <p class="folder-missing-path">{{ props.cwd }}</p>
      <p v-if="error" class="folder-missing-error" role="alert">{{ error }}</p>
    </div>
    <div class="folder-missing-actions">
      <button
        v-if="restoreAvailable"
        class="folder-missing-restore"
        type="button"
        :disabled="busy !== null"
        v-tooltip="restoreTip"
        @click="restore"
      >
        {{ busy === "restore" ? "Восстанавливаю..." : "Восстановить worktree" }}
      </button>
      <button
        class="folder-missing-forget"
        :class="{ confirm: confirmForget }"
        type="button"
        :disabled="busy !== null"
        v-tooltip="forgetTip"
        @click="forget"
      >
        {{ busy === "forget" ? "Убираю..." : confirmForget ? "Точно убрать?" : "Убрать сессию из списка" }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.folder-missing {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin: 8px 18px 0;
  padding: 9px 12px;
  border: 1px solid var(--warning);
  border-radius: 10px;
  background: var(--warning-soft);
}

.folder-missing-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 260px;
}

.folder-missing-title {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.folder-missing-icon {
  flex-shrink: 0;
  color: var(--warning);
}

.folder-missing-desc {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.folder-missing-path {
  margin: 2px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 11px;
}

.folder-missing-error {
  margin: 2px 0 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.folder-missing-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex-shrink: 0;
}

.folder-missing-restore,
.folder-missing-forget {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.folder-missing-restore {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--accent);
}

.folder-missing-restore:hover:not(:disabled) {
  border-color: var(--accent);
}

.folder-missing-forget:hover:not(:disabled),
.folder-missing-forget.confirm {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

.folder-missing-restore:disabled,
.folder-missing-forget:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .folder-missing {
    margin: 6px 12px 0;
  }

  .folder-missing-restore,
  .folder-missing-forget {
    min-height: 42px;
    font-size: 13px;
  }
}
</style>
