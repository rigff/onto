<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import {
  createGitBranch,
  readGitBranches,
  renameGitBranch,
  switchGitBranch,
  type GitBranch,
} from "../../lib/modules/git-history";
import { pullGitBranch } from "../../lib/modules/git-sync";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { gitStatusFor } from "../../lib/modules/session-git";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import GitBranchDeleteDialog from "./GitBranchDeleteDialog.vue";
import GitPullDialog from "./GitPullDialog.vue";

/** Панель ветки во вкладке «История»: меню переключения веток, создание
 *  новой ветки и подтягивание изменений из upstream. */
const props = defineProps<{
  cwd: string;
  tabBusy: boolean;
  refreshKey: number;
}>();
const emit = defineEmits<{ notice: [text: string, error: boolean]; changed: [] }>();

const status = computed(() => gitStatusFor(props.cwd));
const currentBranch = computed(() => status.value?.branch ?? "");
const behindCount = computed(() => status.value?.behind ?? 0);

const root = ref<HTMLElement | null>(null);
const triggerElement = ref<HTMLButtonElement | null>(null);
const menuElement = ref<HTMLElement | null>(null);
const inputElement = ref<HTMLInputElement | null>(null);
const branches = ref<GitBranch[]>([]);
const actionBusy = ref(false);
const activeAction = ref<"switch" | "create" | "pull" | null>(null);
const menuOpen = ref(false);
const branchForm = ref<"new" | "rename" | null>(null);
const branchNameInput = ref("");
const deleteTarget = ref<GitBranch | null>(null);
const pullDiverged = ref<{ ahead: number; behind: number; upstream: string } | null>(null);
let loadRequestId = 0;
let disposeMenuOverlay: (() => void) | null = null;

const busy = computed(() => props.tabBusy || actionBusy.value);
const canPull = computed(() => Boolean(status.value?.upstream) && !busy.value);

const pullTitle = computed(() => {
  const upstream = status.value?.upstream ?? "";
  if (!upstream) return "У ветки нет upstream";
  if (props.tabBusy) return "Дождитесь конца хода, чтобы забрать изменения";
  if (actionBusy.value) return "Операция с веткой уже идет";
  return `Забрать изменения из ${upstream} (git fetch + pull)`;
});

const pullTip = computed<TooltipContent>(() => {
  const upstream = status.value?.upstream ?? "";
  if (!upstream) {
    return {
      description: "Забрать изменения из remote",
      note: "У ветки нет upstream: сначала опубликуйте ее кнопкой Пуш",
    };
  }
  const description = `Забрать изменения из ${upstream}`;
  if (props.tabBusy) return { description, note: "Идет ход: дождитесь его конца" };
  if (actionBusy.value) return { description, note: "Операция с веткой уже идет" };
  return {
    description,
    lines: ["Сначала git fetch, потом fast-forward", "Если ветка разошлась - спросит: merge или rebase"],
  };
});

const triggerTitle = computed<TooltipContent>(() => {
  const description = "Ветки: переключить, создать, переименовать или удалить";
  if (props.tabBusy) return { description, note: "Идет ход: дождитесь его конца" };
  if (actionBusy.value) return { description, note: "Операция с веткой уже идет" };
  return { description };
});

const formSubmitTitle = computed(() => {
  if (busy.value) return "Дождитесь конца операции";
  if (!branchNameInput.value.trim()) {
    return branchForm.value === "rename" ? "Введите новое имя ветки" : "Введите имя ветки";
  }
  return branchForm.value === "rename"
    ? "Переименовать текущую ветку (git branch -m)"
    : "Создать ветку от текущей и переключиться (git switch -c)";
});

// Текущая ветка могла появиться в статусе раньше, чем в for-each-ref
// (например, у еще не созданного первого коммита).
const branchChoices = computed<GitBranch[]>(() => {
  const list = [...branches.value];
  const current = status.value;
  if (current?.branch && !list.some((branch) => branch.name === current.branch)) {
    list.unshift({
      name: current.branch,
      current: true,
      upstream: current.upstream,
      ahead: current.ahead,
      behind: current.behind,
      date: "",
      subject: "",
      worktreePath: "",
    });
  }
  return list;
});

function branchBlockedByWorktree(branch: GitBranch): boolean {
  return !branch.current && branch.worktreePath.length > 0;
}

function branchOptionLabel(branch: GitBranch): string {
  const parts = [branch.name];
  if (branch.ahead > 0) parts.push(`впереди ${branch.ahead}`);
  if (branch.behind > 0) parts.push(`позади ${branch.behind}`);
  if (branchBlockedByWorktree(branch)) parts.push("занята в worktree");
  return parts.join(" · ");
}

async function loadBranches(): Promise<void> {
  const requestId = ++loadRequestId;
  try {
    const result = await readGitBranches(props.cwd);
    if (requestId === loadRequestId) branches.value = result;
  } catch (error) {
    if (requestId === loadRequestId) emit("notice", describeError(error), true);
  }
}

function unbindMenu(): void {
  disposeMenuOverlay?.();
  disposeMenuOverlay = null;
  document.removeEventListener("pointerdown", onOutsidePointer, true);
}

function closeMenu(restoreFocus = false): void {
  if (!menuOpen.value) return;
  unbindMenu();
  menuOpen.value = false;
  branchForm.value = null;
  branchNameInput.value = "";
  if (restoreFocus) void nextTick(() => triggerElement.value?.focus());
}

function openBranchForm(kind: "new" | "rename"): void {
  if (busy.value || (kind === "rename" && !currentBranch.value)) return;
  branchForm.value = kind;
  branchNameInput.value = kind === "rename" ? currentBranch.value : "";
  void nextTick(() => {
    inputElement.value?.focus();
    if (kind === "rename") inputElement.value?.select();
  });
}

function onOutsidePointer(event: PointerEvent): void {
  if (event.target instanceof Node && root.value?.contains(event.target)) return;
  closeMenu();
}

function openMenu(): void {
  if (busy.value) return;
  menuOpen.value = true;
  branchForm.value = null;
  branchNameInput.value = "";
  disposeMenuOverlay = registerOverlay(() => closeMenu(true));
  document.addEventListener("pointerdown", onOutsidePointer, true);
  void nextTick(() => {
    root.value?.querySelector<HTMLElement>(".git-branch-option.current")?.focus();
  });
}

function toggleMenu(): void {
  if (menuOpen.value) closeMenu(true);
  else openMenu();
}

function moveFocus(step: number): void {
  const items = [...(menuElement.value?.querySelectorAll<HTMLElement>(".git-branch-option") ?? [])];
  if (items.length === 0) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = items[(index + step + items.length) % items.length];
  next?.focus();
}

async function runAction(
  kind: "switch" | "create" | "pull",
  action: () => Promise<string>,
): Promise<void> {
  if (actionBusy.value) return;
  actionBusy.value = true;
  activeAction.value = kind;
  try {
    const summary = await action();
    emit("notice", summary, false);
    emit("changed");
    await loadBranches();
  } catch (error) {
    emit("notice", describeError(error), true);
    await loadBranches();
  } finally {
    actionBusy.value = false;
    activeAction.value = null;
  }
}

function chooseBranch(branch: GitBranch): void {
  if (busy.value) return;
  if (branch.name === currentBranch.value) {
    closeMenu(true);
    return;
  }
  closeMenu(false);
  void runAction("switch", () => switchGitBranch(props.cwd, branch.name));
}

function openDeleteDialog(branch: GitBranch): void {
  if (busy.value || branch.current) return;
  closeMenu(false);
  deleteTarget.value = branch;
}

function onBranchDeleted(summary: string): void {
  deleteTarget.value = null;
  emit("notice", summary, false);
  emit("changed");
  void loadBranches();
}

function submitBranchForm(): void {
  const name = branchNameInput.value.trim();
  if (!name || busy.value) return;
  const kind = branchForm.value;
  if (!kind) return;
  void runAction("create", async () => {
    const summary =
      kind === "rename"
        ? await renameGitBranch(props.cwd, name)
        : await createGitBranch(props.cwd, name);
    closeMenu(false);
    return summary;
  });
}

async function pull(): Promise<void> {
  if (!canPull.value) return;
  actionBusy.value = true;
  activeAction.value = "pull";
  try {
    const outcome = await pullGitBranch(props.cwd);
    if (outcome.kind === "diverged") {
      pullDiverged.value = {
        ahead: outcome.ahead,
        behind: outcome.behind,
        upstream: outcome.upstream,
      };
      return;
    }
    emit("notice", outcome.summary, false);
    emit("changed");
    await loadBranches();
  } catch (error) {
    emit("notice", describeError(error), true);
    await loadBranches();
  } finally {
    actionBusy.value = false;
    activeAction.value = null;
  }
}

function onPullFinished(summary: string): void {
  pullDiverged.value = null;
  emit("notice", summary, false);
  emit("changed");
  void loadBranches();
}

watch(
  () => props.refreshKey,
  () => {
    void loadBranches();
  },
);
watch(
  () => props.cwd,
  () => {
    closeMenu();
    void loadBranches();
  },
);
onMounted(() => {
  void loadBranches();
});
onBeforeUnmount(() => {
  unbindMenu();
});
</script>

<template>
  <div ref="root" class="git-history-bar">
    <button
      ref="triggerElement"
      class="git-branch-trigger"
      :class="{ open: menuOpen }"
      type="button"
      :disabled="busy"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      :aria-label="`Ветка ${currentBranch || 'git'}: открыть список веток`"
      v-tooltip="triggerTitle"
      @click="toggleMenu"
    >
      <Icon
        class="git-branch-trigger-icon"
        :class="{ spinning: activeAction === 'switch' || activeAction === 'create' }"
        :name="activeAction === 'switch' || activeAction === 'create' ? 'refresh' : 'gitBranch'"
        :size="13"
      />
      <span class="git-branch-trigger-name">{{ currentBranch || "git" }}</span>
      <Icon class="git-branch-trigger-chevron" name="chevron" :size="12" :rotate="menuOpen ? 270 : 90" />
    </button>
    <button
      class="git-sync-btn"
      type="button"
      :disabled="!canPull"
      v-tooltip="pullTip"
      :aria-label="pullTitle"
      @click="pull"
    >
      <Icon
        class="row-icon"
        :class="{ spinning: activeAction === 'pull' }"
        :name="activeAction === 'pull' ? 'refresh' : 'arrowDown'"
        :size="12"
      />
      <span class="git-sync-btn-label">Забрать</span>
      <span v-if="behindCount > 0" class="git-sync-count">{{ behindCount }}</span>
    </button>
    <div
      v-if="menuOpen"
      ref="menuElement"
      class="git-branch-menu"
      role="menu"
      aria-label="Ветки"
      @keydown.down.prevent="moveFocus(1)"
      @keydown.up.prevent="moveFocus(-1)"
    >
      <div v-for="branch in branchChoices" :key="branch.name" class="git-branch-item">
        <button
          class="git-branch-option"
          :class="{ current: branch.name === currentBranch }"
          type="button"
          role="menuitemradio"
          :aria-checked="branch.name === currentBranch"
          :aria-label="branchOptionLabel(branch)"
          @click="chooseBranch(branch)"
        >
          <span class="git-branch-check" aria-hidden="true">
            <Icon v-if="branch.name === currentBranch" name="check" :size="12" />
          </span>
          <span class="git-branch-option-name">{{ branch.name }}</span>
          <span v-if="branch.ahead > 0" class="git-branch-track">впереди {{ branch.ahead }}</span>
          <span v-if="branch.behind > 0" class="git-branch-track behind">позади {{ branch.behind }}</span>
          <span
            v-if="branchBlockedByWorktree(branch)"
            class="git-branch-track busy"
            v-tooltip="`Ветка уже выбрана в worktree ${branch.worktreePath}`"
          >
            worktree
          </span>
        </button>
        <button
          v-if="branch.name !== currentBranch"
          class="git-branch-remove"
          type="button"
          :aria-label="`Удалить ветку ${branch.name}`"
          v-tooltip="'Удалить ветку'"
          @click="openDeleteDialog(branch)"
        >
          <Icon name="trash" :size="12" />
        </button>
      </div>
      <div class="git-branch-divider" aria-hidden="true" />
      <template v-if="branchForm === null">
        <button
          class="git-branch-option git-branch-add"
          type="button"
          role="menuitem"
          @click="openBranchForm('new')"
        >
          <span class="git-branch-check" aria-hidden="true">
            <Icon name="plus" :size="12" />
          </span>
          <span class="git-branch-option-name">Новая ветка…</span>
        </button>
        <button
          v-if="currentBranch"
          class="git-branch-option git-branch-add"
          type="button"
          role="menuitem"
          @click="openBranchForm('rename')"
        >
          <span class="git-branch-check" aria-hidden="true">
            <Icon name="pencil" :size="12" />
          </span>
          <span class="git-branch-option-name">Переименовать ветку…</span>
        </button>
      </template>
      <form v-else class="git-branch-form" @submit.prevent="submitBranchForm">
        <input
          ref="inputElement"
          v-model="branchNameInput"
          class="git-branch-input"
          type="text"
          :placeholder="branchForm === 'rename' ? 'Новое имя ветки' : 'Имя ветки'"
          :aria-label="branchForm === 'rename' ? 'Новое имя текущей ветки' : 'Имя новой ветки'"
          autocomplete="off"
          spellcheck="false"
          :disabled="busy"
          v-tooltip="busy ? 'Дождитесь конца операции' : null"
        />
        <button
          class="git-branch-create-btn"
          type="submit"
          :disabled="!branchNameInput.trim() || busy"
          v-tooltip="formSubmitTitle"
        >
          {{ branchForm === "rename" ? "Переименовать" : "Создать" }}
        </button>
      </form>
    </div>
    <GitBranchDeleteDialog
      v-if="deleteTarget"
      :cwd="props.cwd"
      :branch="deleteTarget"
      @close="deleteTarget = null"
      @deleted="onBranchDeleted"
    />
    <GitPullDialog
      v-if="pullDiverged"
      :cwd="props.cwd"
      :ahead="pullDiverged.ahead"
      :behind="pullDiverged.behind"
      :upstream="pullDiverged.upstream"
      @close="pullDiverged = null"
      @finished="onPullFinished"
    />
  </div>
</template>

<style scoped>
.git-history-bar {
  position: relative;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 14px 8px;
}

.git-branch-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: min(240px, 62%);
  height: 28px;
  padding: 0 7px 0 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-branch-trigger:hover:not(:disabled),
.git-branch-trigger.open {
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-branch-trigger:disabled {
  opacity: 0.55;
}

.git-branch-trigger:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-branch-trigger-icon {
  color: var(--text-faint);
}

.git-branch-trigger.open .git-branch-trigger-icon {
  color: var(--accent);
}

.git-branch-trigger-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-branch-trigger-chevron {
  color: var(--text-faint);
}

.git-branch-trigger-icon.spinning {
  animation: git-branch-spin 0.8s linear infinite;
}

.git-sync-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  height: 28px;
  margin-left: auto;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-sync-btn:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-sync-btn:disabled {
  opacity: 0.55;
}

.git-sync-btn:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-sync-btn .spinning {
  animation: git-branch-spin 0.8s linear infinite;
}

.git-sync-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.git-branch-menu {
  position: absolute;
  top: 32px;
  left: 14px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: min(300px, calc(100% - 28px));
  max-height: 230px;
  padding: 4px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--glass-panel);
  box-shadow: var(--shadow);
}

.git-branch-item {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.git-branch-item .git-branch-option {
  flex: 1;
  width: auto;
  min-width: 0;
}

.git-branch-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  opacity: 0.55;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    opacity 0.12s ease;
}

.git-branch-item:hover .git-branch-remove,
.git-branch-item:focus-within .git-branch-remove,
.git-branch-remove:focus-visible {
  opacity: 1;
}

.git-branch-remove:hover {
  color: var(--danger);
  background: var(--danger-soft);
}

.git-branch-remove:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-branch-option {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
  width: 100%;
  min-height: 30px;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  text-align: left;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.git-branch-option:hover,
.git-branch-option:focus-visible {
  outline: none;
  background: var(--hover);
  color: var(--text);
}

.git-branch-option.current {
  color: var(--text);
  font-weight: 600;
}

.git-branch-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  color: var(--text-faint);
}

.git-branch-option.current .git-branch-check {
  color: var(--accent);
}

.git-branch-option-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 12px;
}

.git-branch-add .git-branch-option-name {
  color: var(--text-dim);
  font-family: var(--font);
}

.git-branch-add:hover .git-branch-option-name,
.git-branch-add:focus-visible .git-branch-option-name {
  color: var(--text);
}

.git-branch-track {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.git-branch-track.behind {
  color: var(--warning);
}

.git-branch-track.busy {
  color: var(--warning);
}

.git-branch-divider {
  flex-shrink: 0;
  height: 1px;
  margin: 4px 2px;
  background: var(--border);
}

.git-branch-form {
  display: flex;
  flex-shrink: 0;
  gap: 6px;
  padding: 4px 2px 2px;
}

.git-branch-input {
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

.git-branch-input:focus {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.git-branch-input:disabled {
  opacity: 0.6;
}

.git-branch-create-btn {
  flex-shrink: 0;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--accent-border);
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  white-space: nowrap;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-branch-create-btn:hover:not(:disabled) {
  border-color: var(--accent);
}

.git-branch-create-btn:disabled {
  opacity: 0.55;
}

@keyframes git-branch-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .git-branch-trigger {
    max-width: 62%;
    height: 42px;
    padding: 0 10px;
    font-size: 13px;
  }

  .git-sync-btn {
    min-width: 42px;
    height: 42px;
    padding: 0 9px;
    font-size: 13px;
    border-radius: 8px;
  }

  .git-sync-btn-label {
    display: none;
  }

  .git-branch-menu {
    top: 46px;
    max-height: calc(var(--viewport-h, 100vh) * 46 / 100);
  }

  .git-branch-option {
    min-height: 42px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .git-branch-remove {
    width: 42px;
    height: 42px;
    opacity: 1;
  }

  .git-branch-option-name {
    font-size: 13px;
  }

  .git-branch-track {
    font-size: 12px;
  }

  .git-branch-input {
    height: 42px;
    font-size: 16px;
  }

  .git-branch-create-btn {
    height: 42px;
    padding: 0 14px;
    font-size: 13px;
    border-radius: 8px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-branch-trigger,
  .git-sync-btn,
  .git-branch-option,
  .git-branch-create-btn {
    transition: none;
  }

  .git-branch-trigger-icon.spinning,
  .git-sync-btn .spinning {
    animation: none;
  }
}
</style>
