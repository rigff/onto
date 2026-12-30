<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import {
  applyGitStash,
  dropGitStash,
  readGitStashes,
  stashGitChanges,
  type GitStashEntry,
} from "../../lib/modules/git-stash";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Stash во вкладке «Изменения»: спрятать правки, вернуть (pop), применить
 *  с сохранением записи (apply) или удалить ее. */
const props = defineProps<{
  cwd: string;
  dirty: boolean;
  busy: boolean;
  refreshKey: number;
}>();
const emit = defineEmits<{ notice: [text: string, error: boolean]; changed: []; count: [count: number] }>();

const stashes = ref<GitStashEntry[]>([]);
const running = ref<string | null>(null);
const confirmDrop = ref<string | null>(null);
const loaded = ref(false);
let loadId = 0;

const locked = () => props.busy || running.value !== null;

function lockNote(): string | null {
  if (props.busy) return "Идет ход: дождитесь его конца";
  if (running.value !== null) return "Выполняется действие...";
  return null;
}

function tip(description: string): TooltipContent {
  const note = lockNote();
  return note ? { description, note } : { description };
}

function dropTip(entry: GitStashEntry): TooltipContent {
  if (confirmDrop.value === entry.ref) {
    return { description: "Удалить запись stash", note: "Нажмите еще раз для подтверждения" };
  }
  return tip("Удалить запись (git stash drop)");
}

async function loadStashes(): Promise<void> {
  const requestId = ++loadId;
  try {
    const items = await readGitStashes(props.cwd);
    if (requestId === loadId) stashes.value = items;
  } catch {
    if (requestId === loadId) stashes.value = [];
  } finally {
    if (requestId === loadId) {
      loaded.value = true;
      emit("count", stashes.value.length);
    }
  }
}

async function run(action: string, task: () => Promise<string>): Promise<void> {
  if (locked()) return;
  running.value = action;
  try {
    const summary = await task();
    emit("notice", summary, false);
    emit("changed");
    await loadStashes();
  } catch (caught) {
    emit("notice", describeError(caught), true);
    await loadStashes();
  } finally {
    running.value = null;
  }
}

function stashChanges(): void {
  void run("push", () => stashGitChanges(props.cwd));
}

function applyStash(entry: GitStashEntry, pop: boolean): void {
  void run(`${entry.ref}:${pop ? "pop" : "apply"}`, () => applyGitStash(props.cwd, entry.ref, pop));
}

function dropStash(entry: GitStashEntry): void {
  if (locked()) return;
  if (confirmDrop.value !== entry.ref) {
    confirmDrop.value = entry.ref;
    return;
  }
  confirmDrop.value = null;
  void run(`${entry.ref}:drop`, () => dropGitStash(props.cwd, entry.ref));
}

watch(
  () => [props.cwd, props.refreshKey],
  () => {
    confirmDrop.value = null;
    void loadStashes();
  },
);
onMounted(() => {
  void loadStashes();
});
onBeforeUnmount(() => {
  loadId += 1;
});
</script>

<template>
  <section class="git-stash-panel" aria-label="Stash">
    <div class="git-stash-head">
      <span class="git-stash-title">Stash</span>
      <button
        class="git-stash-push"
        type="button"
        :disabled="locked()"
        v-tooltip="tip('Спрятать все изменения рабочего дерева, включая новые файлы (git stash push -u)')"
        @click="stashChanges"
      >
        {{ running === "push" ? "Прячу..." : "Спрятать изменения" }}
      </button>
    </div>
    <ul v-if="stashes.length > 0" class="git-stash-list">
      <li v-for="entry in stashes" :key="entry.ref" class="git-stash-item">
        <span class="git-stash-message" v-tooltip="entry.message">{{ entry.message }}</span>
        <button
          class="git-stash-btn"
          type="button"
          :disabled="locked()"
          v-tooltip="tip('Вернуть изменения и убрать запись (git stash pop)')"
          @click="applyStash(entry, true)"
        >
          Вернуть
        </button>
        <button
          class="git-stash-btn"
          type="button"
          :disabled="locked()"
          v-tooltip="tip('Применить изменения, оставив запись (git stash apply)')"
          @click="applyStash(entry, false)"
        >
          Взять
        </button>
        <button
          class="git-stash-drop"
          :class="{ confirm: confirmDrop === entry.ref }"
          type="button"
          :disabled="locked()"
          :aria-label="`Удалить запись stash: ${entry.message}`"
          v-tooltip="dropTip(entry)"
          @click="dropStash(entry)"
        >
          <Icon :name="confirmDrop === entry.ref ? 'check' : 'trash'" :size="12" />
        </button>
      </li>
    </ul>
    <p v-else class="git-stash-hint">
      Спрятать изменения можно в stash: рабочее дерево станет чистым, а вернуть их можно отсюда.
    </p>
  </section>
</template>

<style scoped>
.git-stash-panel {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.git-stash-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.git-stash-title {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.git-stash-push {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11px;
  white-space: nowrap;
}

.git-stash-push:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--border-strong);
  background: var(--hover);
}

.git-stash-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  max-height: 110px;
  overflow-y: auto;
  list-style: none;
}

.git-stash-item {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.git-stash-message {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 11px;
}

.git-stash-btn {
  flex-shrink: 0;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11px;
  white-space: nowrap;
}

.git-stash-btn:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--border-strong);
  background: var(--hover);
}

.git-stash-drop {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-faint);
}

.git-stash-drop:hover:not(:disabled),
.git-stash-drop.confirm {
  color: var(--danger);
  background: var(--danger-soft);
}

.git-stash-push:disabled,
.git-stash-btn:disabled,
.git-stash-drop:disabled {
  opacity: 0.5;
}

.git-stash-hint {
  margin: 0;
  color: var(--text-faint);
  font-size: 11px;
  line-height: 1.35;
}

@media (max-width: 720px) {
  .git-stash-push,
  .git-stash-btn,
  .git-stash-drop {
    min-height: 42px;
    min-width: 42px;
  }

  .git-stash-btn {
    font-size: 12px;
  }
}
</style>
