<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { isTauri } from "../../lib/api/transport";
import { plural } from "../../lib/modules/activity-summary";
import { closeCommitDialog, commitDialogTabId, openCommitDialog } from "../../lib/modules/commit-dialog";
import type { DiffLine } from "../../lib/modules/diff";
import { openFileInEditor } from "../../lib/modules/editor-links";
import { readGitFileDiff, repoAbsolutePath } from "../../lib/modules/git-file-diff";
import { groupGitChanges } from "../../lib/modules/git-change-groups";
import { readGitRemotes } from "../../lib/modules/git-sync";
import { gitPanelRequest } from "../../lib/modules/git-panel";
import { describeGitPush } from "../../lib/modules/git-push-state";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { isFolderMissing } from "../../lib/modules/session-folder";
import {
  changedSessionFiles,
  discardGitFile,
  gitChangeBreakdown,
  gitChangeBreakdownParts,
  gitPathForSessionFile,
  gitPathKey,
  gitStatusFor,
  refreshGitStatus,
  type GitChangedFile,
} from "../../lib/modules/session-git";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import CommitDialog from "./CommitDialog.vue";
import FileDiffDialog from "./FileDiffDialog.vue";
import GitChangesPanel from "./GitChangesPanel.vue";
import GitConflictPanel from "./GitConflictPanel.vue";
import GitDiffPanel from "./GitDiffPanel.vue";
import GitHistoryPanel from "./GitHistoryPanel.vue";
import GitPanelFooter from "./GitPanelFooter.vue";
import GitPushDialog from "./GitPushDialog.vue";
import GitStashPanel from "./GitStashPanel.vue";

/** Ветка git в шапке: по клику раскрывается поповер с состоянием рабочего
 *  дерева, файлами сессии, историей коммитов и действиями ветки. */
const props = defineProps<{ tab: SessionTab }>();

const status = computed(() => gitStatusFor(props.tab.cwd));
/** Папки сессии нет: git-состояние устарело, чип не показываем. */
const folderMissing = computed(() => isFolderMissing(props.tab.cwd));
const refreshing = ref(false);
const open = ref(false);
const expanded = ref(false);
const dialogOpen = computed(() => commitDialogTabId.value === props.tab.id);
const notice = ref<{ text: string; error: boolean } | null>(null);
const chipElement = ref<HTMLButtonElement | null>(null);
const popoverElement = ref<HTMLElement | null>(null);
const selectedChange = ref<GitChangedFile | null>(null);
const diffLines = ref<DiffLine[]>([]);
const diffStats = ref({ added: 0, removed: 0 });
const diffLoading = ref(false);
const diffError = ref<string | null>(null);
const largeDiffOpen = ref(false);
const lastOpenedPath = ref<string | null>(null);
const canOpenInEditor = isTauri();
type GitPopTab = "changes" | "history";
const GIT_POP_TABS: Array<{ id: GitPopTab; label: string }> = [
  { id: "changes", label: "Изменения" },
  { id: "history", label: "История" },
];
const activeTab = ref<GitPopTab>("changes");
const historyRefreshKey = ref(0);
const pushDialogOpen = ref(false);
const remotes = ref<string[]>([]);
const remotesLoaded = ref(false);
let diffRequestId = 0;
let refreshTimer: number | undefined;
let noticeTimer: number | undefined;

async function refresh(spin = false): Promise<void> {
  if (spin) refreshing.value = true;
  try {
    await refreshGitStatus(props.tab.cwd);
  } finally {
    if (spin) refreshing.value = false;
  }
}

async function refreshRemotes(): Promise<void> {
  try {
    remotes.value = await readGitRemotes(props.tab.cwd);
  } catch {
    remotes.value = [];
  } finally {
    remotesLoaded.value = true;
  }
}

function scheduleRefresh(): void {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    void refresh();
  }, 350);
}

watch(
  () => props.tab.cwd,
  () => {
    remotesLoaded.value = false;
    void refresh();
    void refreshRemotes();
  },
  { immediate: true },
);
watch(
  () => props.tab.busy,
  (busy, wasBusy) => {
    if (wasBusy && !busy) void refresh();
  },
);
watch(
  () => props.tab.messages.length,
  () => {
    if (!props.tab.busy) scheduleRefresh();
  },
);

// Папка может стать git-репозиторием позже (git init в терминале или
// агентом): пока репозитория нет, тихо проверяем статус и по фокусу окна.
let repoWatchTimer: number | undefined;
function syncRepoWatch(): void {
  if (status.value?.isRepo === true) {
    if (repoWatchTimer !== undefined) {
      window.clearInterval(repoWatchTimer);
      repoWatchTimer = undefined;
    }
    return;
  }
  if (repoWatchTimer !== undefined) return;
  repoWatchTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") void refresh();
  }, 5000);
}
watch(() => status.value?.isRepo, syncRepoWatch, { immediate: true });
function onWindowFocus(): void {
  void refresh();
}
onMounted(() => {
  window.addEventListener("focus", onWindowFocus);
  syncRepoWatch();
});

function resetDiff(): void {
  diffRequestId += 1;
  selectedChange.value = null;
  diffLines.value = [];
  diffStats.value = { added: 0, removed: 0 };
  diffError.value = null;
  diffLoading.value = false;
  largeDiffOpen.value = false;
  pushDialogOpen.value = false;
}

function selectTab(tab: GitPopTab): void {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
}

async function refreshActive(spin = false): Promise<void> {
  await refresh(spin);
  await refreshRemotes();
  historyRefreshKey.value += 1;
}

const pushState = computed(() =>
  describeGitPush({
    status: status.value,
    remotes: remotes.value,
    remotesLoaded: remotesLoaded.value,
    busy: props.tab.busy,
  }),
);

function openPushDialog(): void {
  if (pushState.value.disabled) return;
  pushDialogOpen.value = true;
}

function onPushed(summary: string): void {
  pushDialogOpen.value = false;
  showNotice(summary);
  void refresh();
  void refreshRemotes();
  historyRefreshKey.value += 1;
}

function closeDiff(focusList = true): void {
  resetDiff();
  if (!focusList) return;
  void nextTick(() => {
    popoverElement.value?.querySelector<HTMLElement>(".git-pop-file.active")?.focus();
  });
}

async function openDiff(change: GitChangedFile): Promise<void> {
  const current = status.value;
  if (!current) return;
  resetDiff();
  const requestId = diffRequestId;
  selectedChange.value = change;
  lastOpenedPath.value = change.path;
  diffLoading.value = true;
  try {
    const result = await readGitFileDiff(props.tab.cwd, current, change);
    if (requestId !== diffRequestId) return;
    diffLines.value = result.lines;
    diffStats.value = result.stats;
  } catch (caught) {
    if (requestId !== diffRequestId) return;
    diffError.value = describeError(caught);
  } finally {
    if (requestId === diffRequestId) diffLoading.value = false;
  }
}

function openDiffInEditor(): void {
  const change = selectedChange.value;
  const current = status.value;
  if (!change || !current) return;
  const absolute = repoAbsolutePath(props.tab.cwd, current.repoPrefix, change.path);
  void openFileInEditor(absolute).catch((error: unknown) => {
    console.error("[onto] Не удалось открыть файл в редакторе:", error);
  });
}

let disposeOverlay: (() => void) | null = null;
watch(open, async (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (value) {
    expanded.value = false;
    disposeOverlay = registerOverlay(() => {
      if (expanded.value) expanded.value = false;
      else if (selectedChange.value) closeDiff();
      else open.value = false;
    });
    resetDiff();
    void refresh();
    void refreshRemotes();
    await nextTick();
    // Фокус на главном действии: коммит, иначе пуш, иначе обновление.
    const popover = popoverElement.value;
    const target =
      popover?.querySelector<HTMLElement>(".git-pop-action.primary:not(:disabled)") ??
      popover?.querySelector<HTMLElement>(".git-pop-action:not(:disabled)") ??
      popover?.querySelector<HTMLElement>(".git-icon-action:not(:disabled)");
    target?.focus();
  } else {
    expanded.value = false;
    resetDiff();
    chipElement.value?.focus();
  }
});

watch(gitPanelRequest, async (request) => {
  if (!request || request.tabId !== props.tab.id) return;
  if (!status.value) await refresh();
  if (!status.value?.isRepo) return;
  activeTab.value = request.view;
  open.value = true;
});
onBeforeUnmount(() => {
  disposeOverlay?.();
  if (commitDialogTabId.value === props.tab.id) closeCommitDialog();
  window.clearTimeout(refreshTimer);
  window.clearTimeout(noticeTimer);
  window.removeEventListener("focus", onWindowFocus);
  if (repoWatchTimer !== undefined) window.clearInterval(repoWatchTimer);
});

function showNotice(text: string, error = false): void {
  window.clearTimeout(noticeTimer);
  notice.value = { text, error };
  noticeTimer = window.setTimeout(
    () => {
      notice.value = null;
    },
    error ? 6000 : 3500,
  );
}

function toggle(): void {
  if (!open.value) activeTab.value = "changes";
  open.value = !open.value;
}

const dirtyCountLabel = computed(() => {
  const count = status.value?.dirtyCount ?? 0;
  return `${count} ${plural(count, "изменение", "изменения", "изменений")}`;
});

const chipAria = computed(() => {
  const current = status.value;
  const branch = current?.branch || "git";
  if (!current || current.dirtyCount === 0) return `Ветка ${branch} · рабочее дерево чистое`;
  return `Ветка ${branch} · ${dirtyCountLabel.value}`;
});
const chipTitle = computed<TooltipContent>(() => {
  const current = status.value;
  const branch = current?.branch || "git";
  if (!current || current.dirtyCount === 0) {
    return { title: `Ветка ${branch}`, description: "Рабочее дерево чистое" };
  }
  return {
    title: `Ветка ${branch}`,
    description: dirtyCountLabel.value,
    lines: gitChangeBreakdownParts(current.changes).map((part) => `${part.label}: ${part.count}`),
  };
});

const stateLabel = computed(() => {
  const current = status.value;
  if (!current || current.dirtyCount === 0) return "Рабочее дерево чистое";
  const breakdown = gitChangeBreakdown(current.changes);
  return `В рабочем дереве ${dirtyCountLabel.value}${breakdown ? `: ${breakdown}` : ""}`;
});
const breakdownParts = computed(() => gitChangeBreakdownParts(status.value?.changes ?? []));

const sessionChanged = computed(() => changedSessionFiles(props.tab, status.value));
const sessionPathKeys = computed(() => {
  const current = status.value;
  const keys = new Set<string>();
  if (!current) return keys;
  for (const file of sessionChanged.value) {
    keys.add(gitPathKey(gitPathForSessionFile(file.path, current), props.tab.cwd));
  }
  return keys;
});

function isSessionFile(file: string): boolean {
  return sessionPathKeys.value.has(gitPathKey(file, props.tab.cwd));
}

const changeGroups = computed(() =>
  groupGitChanges(status.value?.changes ?? [], isSessionFile),
);

const commitDisabled = computed(() => props.tab.busy || (status.value?.dirtyCount ?? 0) === 0);
const commitTitle = computed(() => {
  if (props.tab.busy) return "Дождитесь конца хода, чтобы закоммитить изменения";
  const dirty = status.value?.dirtyCount ?? 0;
  if (dirty === 0) return "В рабочем дереве нет изменений для коммита";
  return `Закоммитить изменения: ${dirtyCountLabel.value} (выбор файлов и сообщение)`;
});
const commitNote = computed(() => {
  if (props.tab.busy) return "Идет ответ: коммит доступен после конца хода.";
  return null;
});

const stashOpen = ref(false);
const stashCount = ref(0);
const stashAvailable = computed(
  () =>
    activeTab.value === "changes" &&
    ((status.value?.dirtyCount ?? 0) > 0 || stashCount.value > 0),
);
watch(stashAvailable, (available) => {
  if (!available) stashOpen.value = false;
});
watch(activeTab, (tab) => {
  if (tab !== "changes") stashOpen.value = false;
});

const discarding = ref(false);
async function discardSelected(): Promise<void> {
  const change = selectedChange.value;
  if (!change || discarding.value || props.tab.busy) return;
  discarding.value = true;
  try {
    const summary = await discardGitFile(props.tab.cwd, change);
    showNotice(summary);
    resetDiff();
    await refresh();
    historyRefreshKey.value += 1;
  } catch (caught) {
    showNotice(describeError(caught), true);
  } finally {
    discarding.value = false;
  }
}

function openDialog(): void {
  if (commitDisabled.value) return;
  open.value = false;
  openCommitDialog(props.tab.id);
}

function onCommitted(summary: string): void {
  closeCommitDialog();
  showNotice(summary);
  void refresh();
  historyRefreshKey.value += 1;
}

/** Действие с коммитом из истории (revert, reset, ветка...): обновляем
 *  состояние git и перечитываем историю с ветками. */
function onHistoryChanged(): void {
  void refresh();
  historyRefreshKey.value += 1;
}
</script>

<template>
  <div class="git-control">
    <button
      v-if="status?.isRepo && !folderMissing"
      ref="chipElement"
      class="git-chip"
      :class="{ dirty: status.dirtyCount > 0, open }"
      type="button"
      :aria-expanded="open"
      aria-haspopup="dialog"
      v-tooltip="chipTitle"
      :aria-label="chipAria"
      @click="toggle"
    >
      <Icon class="git-chip-icon" name="gitBranch" :size="12" />
      <span class="git-branch-name">{{ status.branch || "git" }}</span>
      <template v-if="status.dirtyCount > 0">
        <span class="git-dirty-dot" aria-hidden="true" />
        <span class="git-changes">{{ status.dirtyCount }}</span>
      </template>
    </button>
    <span v-if="notice && !open" class="git-notice" :class="{ error: notice.error }" role="status">
      {{ notice.text }}
    </span>

    <Transition name="git-fade">
      <div
        v-if="open"
        class="git-backdrop"
        :class="{ full: expanded }"
        @click="expanded ? (expanded = false) : (open = false)"
      />
    </Transition>
    <Transition name="git-pop">
      <div
        v-if="open && status?.isRepo && !folderMissing"
        ref="popoverElement"
        class="git-popover"
        :class="{
          'diff-open': selectedChange !== null,
          'wide-open': selectedChange === null && activeTab === 'history',
          'full-open': expanded,
        }"
        role="dialog"
        aria-label="Git: ветка и изменения"
      >
        <template v-if="!selectedChange">
          <div class="git-pop-head">
            <Icon class="git-pop-head-icon" name="gitBranch" :size="13" />
            <span class="git-pop-branch" v-tooltip="status.branch || 'git'">{{ status.branch || "git" }}</span>
            <span v-if="status.dirtyCount > 0" class="git-pop-total">{{ dirtyCountLabel }}</span>
            <button
              class="git-pop-full"
              type="button"
              v-tooltip="expanded ? 'Свернуть панель' : 'Открыть панель в полном размере'"
              :aria-label="expanded ? 'Свернуть панель' : 'Открыть панель в полном размере'"
              :aria-pressed="expanded"
              @click="expanded = !expanded"
            >
              <Icon class="row-icon" :name="expanded ? 'wrap' : 'expand'" :size="12" />
              <span class="git-pop-full-label">{{ expanded ? "Свернуть" : "Развернуть" }}</span>
            </button>
          </div>
          <div class="git-pop-tabs" role="tablist" aria-label="Разделы git">
            <button
              v-for="tabItem in GIT_POP_TABS"
              :key="tabItem.id"
              class="git-pop-tab"
              :class="{ active: activeTab === tabItem.id }"
              type="button"
              role="tab"
              :aria-selected="activeTab === tabItem.id"
              @click="selectTab(tabItem.id)"
            >
              {{ tabItem.label }}
            </button>
          </div>
          <p v-if="notice" class="git-pop-notice" :class="{ error: notice.error }" role="status">
            {{ notice.text }}
          </p>
          <GitConflictPanel
            v-if="status"
            :cwd="tab.cwd"
            :status="status"
            :busy="tab.busy"
            @notice="showNotice"
            @changed="onHistoryChanged"
          />
          <GitChangesPanel
            v-if="activeTab === 'changes'"
            :status="status"
            :state-label="stateLabel"
            :groups="changeGroups"
            :breakdown-parts="breakdownParts"
            :last-opened-path="lastOpenedPath"
            @open="openDiff"
          />
          <GitHistoryPanel
            v-else
            :cwd="tab.cwd"
            :tab-busy="tab.busy"
            :refresh-key="historyRefreshKey"
            @notice="showNotice"
            @changed="onHistoryChanged"
          />
          <div
            v-if="activeTab === 'changes'"
            class="git-stash-drawer"
            :class="{ open: stashOpen }"
            :inert="!stashOpen"
          >
            <GitStashPanel
              :cwd="tab.cwd"
              :dirty="(status?.dirtyCount ?? 0) > 0"
              :busy="tab.busy"
              :refresh-key="historyRefreshKey"
              @notice="showNotice"
              @changed="onHistoryChanged"
              @count="stashCount = $event"
            />
          </div>
          <p v-if="activeTab === 'changes' && commitNote" class="git-pop-note">
            {{ commitNote }}
          </p>
        </template>
        <GitDiffPanel
          v-else
          :change="selectedChange"
          :lines="diffLines"
          :stats="diffStats"
          :loading="diffLoading"
          :error="diffError"
          :can-open-in-editor="canOpenInEditor"
          :discard-blocked="tab.busy"
          :discarding="discarding"
          @back="closeDiff()"
          @expand="largeDiffOpen = true"
          @open-editor="openDiffInEditor"
          @discard="discardSelected"
        />
        <GitPanelFooter
          :refreshing="refreshing"
          :commit-available="Boolean(status?.isRepo)"
          :commit-disabled="commitDisabled"
          :commit-title="commitTitle"
          :push="pushState"
          :stash-available="stashAvailable"
          :stash-count="stashCount"
          :stash-open="stashOpen"
          @refresh="refreshActive(true)"
          @commit="openDialog"
          @push="openPushDialog"
          @stash="stashOpen = !stashOpen"
        />
      </div>
    </Transition>
    <CommitDialog v-if="dialogOpen" :tab="tab" @close="closeCommitDialog" @committed="onCommitted" />
    <GitPushDialog
      v-if="pushDialogOpen"
      :cwd="tab.cwd"
      :branch="status?.branch || 'git'"
      :upstream="status?.upstream || ''"
      :ahead="status?.ahead || 0"
      :behind="status?.behind || 0"
      @close="pushDialogOpen = false"
      @pushed="onPushed"
    />
    <FileDiffDialog
      v-if="largeDiffOpen && selectedChange"
      :file-path="selectedChange.path"
      :lines="diffLines"
      :stats="diffStats"
      :can-open-in-editor="canOpenInEditor"
      @close="largeDiffOpen = false"
      @open-editor="openDiffInEditor"
    />
  </div>
</template>

<style scoped>
.git-control {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.git-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;
}

.git-chip:hover,
.git-chip.open {
  background: var(--hover);
  border-color: var(--border);
  color: var(--text);
}

.git-chip-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.git-chip:hover .git-chip-icon,
.git-chip.open .git-chip-icon {
  color: var(--text);
}

.git-branch-name {
  min-width: 0;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 12px;
}

.git-chip:hover .git-branch-name,
.git-chip.open .git-branch-name {
  color: var(--text);
}

.git-dirty-dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--warning);
  box-shadow: 0 0 6px var(--warning-soft);
}

.git-changes {
  flex-shrink: 0;
  color: var(--text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.git-notice {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 5;
  max-width: min(340px, calc(var(--viewport-w, 100vw) - 24px));
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--glass-panel);
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
  box-shadow: var(--shadow);
}

.git-notice.error {
  color: var(--danger);
}

.git-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

.git-backdrop.full {
  z-index: 84;
  background: var(--backdrop);
}

.git-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 41;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(360px, calc(var(--viewport-w, 100vw) - 24px));
  padding: 12px 14px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  transform-origin: top right;
}

.git-popover.diff-open {
  width: min(560px, calc(var(--viewport-w, 100vw) - 24px));
}

.git-popover.wide-open {
  width: min(540px, calc(var(--viewport-w, 100vw) - 24px));
}

/* Полноформатный режим: та же панель становится крупным модальным окном. */
.git-popover.full-open {
  position: fixed;
  top: 50%;
  left: 50%;
  right: auto;
  z-index: 85;
  width: min(1040px, calc(var(--viewport-w, 100vw) - 48px));
  height: min(calc(var(--viewport-h, 100vh) * 84 / 100), 820px);
  max-height: calc(var(--viewport-h, 100vh) - 48px);
  padding: 16px 14px;
  overflow: hidden;
  transform: translate(-50%, -50%);
  transform-origin: center;
}

/* Во весь размер содержимое растягивается, скроллится только список. */
.git-popover.full-open :deep(.git-pop-scroll),
.git-popover.full-open :deep(.git-pop-history) {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
}

.git-popover.full-open :deep(.git-history-scroll) {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
}

.git-popover.full-open :deep(.git-pop-diff) {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.git-popover.full-open :deep(.git-pop-diff .diff-lines) {
  max-height: none;
}

.git-pop-enter-active,
.git-pop-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.git-pop-enter-from,
.git-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

.git-fade-enter-active,
.git-fade-leave-active {
  transition: opacity 0.15s ease;
}

.git-fade-enter-from,
.git-fade-leave-to {
  opacity: 0;
}

.git-pop-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.git-pop-head-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.git-pop-branch {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
  font-weight: 600;
}

.git-pop-total {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  white-space: nowrap;
}

.git-pop-full {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 4px;
  height: 24px;
  margin-left: 4px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 11px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-pop-full:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.git-pop-full:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-pop-tabs {
  display: flex;
  align-self: flex-start;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--surface-high);
}

.git-pop-tab {
  height: 24px;
  padding: 0 14px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease;
}

.git-pop-tab:hover {
  color: var(--text);
}

.git-pop-tab.active {
  background: var(--tab-active-bg);
  color: var(--text);
  font-weight: 600;
  box-shadow: var(--tab-active-shadow);
}

.git-pop-tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-pop-note {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

/* Stash - выезжающий из-за футера ящик: в покое места не занимает, кнопка
   в футере открывает и закрывает его. */
.git-stash-drawer {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 50px;
  z-index: 6;
  visibility: hidden;
  opacity: 0;
  transform: translateY(14px);
  pointer-events: none;
  transition:
    transform 0.18s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.14s ease,
    visibility 0s linear 0.18s;
}

.git-stash-drawer.open {
  visibility: visible;
  opacity: 1;
  transform: none;
  pointer-events: auto;
  transition:
    transform 0.18s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.14s ease,
    visibility 0s;
}

.git-stash-drawer :deep(.git-stash-panel) {
  background: var(--glass-panel);
  box-shadow: var(--shadow);
}

.git-popover.full-open .git-stash-drawer {
  bottom: 54px;
}

/* Итог действия с веткой или git: раньше уведомление жило под шапкой и
   пряталось за открытым поповером, поэтому теперь показывается внутри него. */
.git-pop-notice {
  margin: 0;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.git-pop-notice.error {
  border-color: var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
}

@media (max-width: 720px) {
  /* На мобильном поповер фиксирован у верха экрана; уведомление - под шапкой. */
  .git-control {
    position: static;
  }

  .git-chip {
    min-height: 42px;
    padding: 10px 8px;
    border-radius: 10px;
  }

  .git-branch-name {
    max-width: 84px;
    font-size: 13px;
  }

  .git-notice {
    position: absolute;
    top: calc(100% + 4px);
    right: 10px;
    z-index: 10;
    padding: 3px 8px;
    background: var(--glass-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow);
  }

  .git-popover,
  .git-popover.diff-open,
  .git-popover.wide-open {
    position: fixed;
    top: 60px;
    left: 12px;
    right: 12px;
    width: auto;
    max-height: min(calc(var(--viewport-h, 100vh) * 78 / 100), 560px);
    overflow-y: auto;
    transform-origin: top center;
  }

  .git-popover.diff-open {
    max-height: min(calc(var(--viewport-h, 100vh) * 82 / 100), 600px);
  }

  .git-pop-tab {
    height: 42px;
    padding: 0 16px;
    font-size: 13px;
    border-radius: 8px;
  }

  .git-pop-full {
    justify-content: center;
    width: 42px;
    height: 42px;
    margin-left: 2px;
    padding: 0;
  }

  .git-pop-full-label {
    display: none;
  }

  .git-popover.full-open {
    top: 12px;
    left: 12px;
    right: 12px;
    bottom: 12px;
    width: auto;
    height: auto;
    max-height: none;
    padding: 12px 14px;
    transform: none;
    border-radius: 16px;
  }

  .git-pop-note {
    font-size: 13px;
  }

  .git-pop-notice {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-chip,
  .git-pop-full,
  .git-pop-tab,
  .git-stash-drawer {
    transition: none;
  }

  .git-pop-enter-from,
  .git-pop-leave-to {
    transform: none;
  }
}
</style>
