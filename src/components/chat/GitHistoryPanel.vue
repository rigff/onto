<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { plural } from "../../lib/modules/activity-summary";
import { copyText } from "../../lib/modules/code-copy";
import type { DiffLine } from "../../lib/modules/diff";
import {
  GIT_HISTORY_PAGE_SIZE,
  readGitCommitCount,
  readGitCommitDiff,
  readGitLog,
  type GitCommit,
} from "../../lib/modules/git-history";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import GitBranchBar from "./GitBranchBar.vue";
import GitCommitDialog from "./GitCommitDialog.vue";
import GitCommitList from "./GitCommitList.vue";

/** Вкладка «История»: панель ветки, поиск, журнал коммитов с графом и
 *  экран коммита с diff и действиями. */
const props = defineProps<{
  cwd: string;
  tabBusy: boolean;
  refreshKey: number;
}>();
const emit = defineEmits<{ notice: [text: string, error: boolean]; changed: [] }>();

const commits = ref<GitCommit[]>([]);
const totalCount = ref(0);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref<string | null>(null);
const copiedHash = ref<string | null>(null);
const query = ref("");
const appliedQuery = ref("");
const searchHasMore = ref(false);
const activeCommit = ref<GitCommit | null>(null);
const commitView = ref<{
  lines: DiffLine[];
  stats: { added: number; removed: number };
} | null>(null);
let loadRequestId = 0;
let copyTimer: number | undefined;
let searchTimer: number | undefined;

const hasMore = computed(() =>
  appliedQuery.value ? searchHasMore.value : commits.value.length < totalCount.value,
);

const historyStatus = computed(() => {
  if (copiedHash.value) {
    const short = commits.value.find((commit) => commit.hash === copiedHash.value)?.shortHash;
    return `Хеш ${short ?? copiedHash.value.slice(0, 7)} скопирован`;
  }
  const loaded = commits.value.length;
  if (appliedQuery.value) {
    const label = `${loaded}${hasMore.value ? "+" : ""} ${plural(loaded, "коммит", "коммита", "коммитов")}`;
    return `Найдено: ${label}`;
  }
  const total = Math.max(totalCount.value, loaded);
  const label = `${total} ${plural(total, "коммит", "коммита", "коммитов")}`;
  if (loaded < total) return `${loaded} из ${label} · новые сверху`;
  return `${label} · новые сверху`;
});

async function loadHistory(): Promise<void> {
  const requestId = ++loadRequestId;
  const search = appliedQuery.value;
  loading.value = true;
  loadingMore.value = false;
  error.value = null;
  try {
    if (search) {
      const page = await readGitLog(props.cwd, GIT_HISTORY_PAGE_SIZE, 0, search);
      if (requestId !== loadRequestId) return;
      commits.value = page;
      totalCount.value = page.length;
      searchHasMore.value = page.length === GIT_HISTORY_PAGE_SIZE;
      return;
    }
    const [page, total] = await Promise.all([
      readGitLog(props.cwd, GIT_HISTORY_PAGE_SIZE, 0),
      readGitCommitCount(props.cwd),
    ]);
    if (requestId !== loadRequestId) return;
    commits.value = page;
    totalCount.value = Math.max(total, page.length);
  } catch (caught) {
    if (requestId === loadRequestId) error.value = describeError(caught);
  } finally {
    if (requestId === loadRequestId) loading.value = false;
  }
}

async function loadMore(): Promise<void> {
  if (loadingMore.value || loading.value || !hasMore.value) return;
  const requestId = loadRequestId;
  loadingMore.value = true;
  try {
    const page = await readGitLog(
      props.cwd,
      GIT_HISTORY_PAGE_SIZE,
      commits.value.length,
      appliedQuery.value,
    );
    if (requestId !== loadRequestId) return;
    const known = new Set(commits.value.map((commit) => commit.hash));
    const fresh = page.filter((commit) => !known.has(commit.hash));
    commits.value = [...commits.value, ...fresh];
    if (appliedQuery.value) {
      searchHasMore.value = page.length === GIT_HISTORY_PAGE_SIZE && fresh.length > 0;
    } else if (fresh.length === 0) {
      // Пустая или повторная страница значит, что новых коммитов больше нет.
      totalCount.value = commits.value.length;
    }
  } catch (caught) {
    if (requestId === loadRequestId) emit("notice", describeError(caught), true);
  } finally {
    if (requestId === loadRequestId) loadingMore.value = false;
  }
}

async function copyHash(commit: GitCommit): Promise<void> {
  if (!(await copyText(commit.hash))) return;
  window.clearTimeout(copyTimer);
  copiedHash.value = commit.hash;
  copyTimer = window.setTimeout(() => {
    copiedHash.value = null;
  }, 2000);
}

async function openCommit(commit: GitCommit): Promise<void> {
  try {
    const diff = await readGitCommitDiff(props.cwd, commit);
    activeCommit.value = commit;
    commitView.value = { lines: diff.lines, stats: diff.stats };
  } catch (caught) {
    emit("notice", describeError(caught), true);
  }
}

function closeCommit(): void {
  activeCommit.value = null;
  commitView.value = null;
}

function onBranchChanged(): void {
  void loadHistory();
}

watch(query, () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    appliedQuery.value = query.value.trim();
    void loadHistory();
  }, 250);
});
watch(
  () => props.refreshKey,
  () => {
    void loadHistory();
  },
);
watch(
  () => props.cwd,
  () => {
    closeCommit();
    void loadHistory();
  },
);
onMounted(() => {
  void loadHistory();
});
onBeforeUnmount(() => {
  window.clearTimeout(copyTimer);
  window.clearTimeout(searchTimer);
});
</script>

<template>
  <div class="git-pop-history">
    <GitBranchBar
      :cwd="props.cwd"
      :tab-busy="props.tabBusy"
      :refresh-key="props.refreshKey"
      @notice="(text, error) => emit('notice', text, error)"
      @changed="onBranchChanged"
    />
    <label class="git-history-search">
      <Icon class="git-history-search-icon" name="search" :size="12" />
      <input
        v-model="query"
        class="git-history-search-input"
        type="search"
        placeholder="Поиск по сообщению или хешу"
        aria-label="Поиск по истории коммитов"
        autocomplete="off"
        spellcheck="false"
      />
    </label>
    <p class="git-history-status" role="status" aria-live="polite">
      {{ historyStatus }}
    </p>
    <div class="git-history-scroll">
      <p v-if="loading" class="git-pop-diff-state git-history-state">Загружаю историю...</p>
      <p v-else-if="error" class="git-pop-diff-state git-history-state error" role="alert">
        {{ error }}
      </p>
      <p v-else-if="commits.length === 0" class="git-pop-diff-state git-history-state">
        {{ appliedQuery ? "Ничего не найдено: измените запрос" : "Коммитов пока нет" }}
      </p>
      <template v-else>
        <GitCommitList :commits="commits" :copied-hash="copiedHash" @open="openCommit" @copy="copyHash" />
        <button
          v-if="hasMore"
          class="git-history-more"
          type="button"
          :disabled="loadingMore"
          v-tooltip="loadingMore ? 'Загружаю следующую порцию коммитов...' : 'Загрузить еще коммиты'"
          @click="loadMore"
        >
          {{ loadingMore ? "Загружаю..." : "Показать ещё" }}
        </button>
      </template>
    </div>
    <GitCommitDialog
      v-if="commitView && activeCommit"
      :cwd="props.cwd"
      :commit="activeCommit"
      :lines="commitView.lines"
      :stats="commitView.stats"
      :busy="props.tabBusy"
      @close="closeCommit"
      @notice="(text, error) => emit('notice', text, error)"
      @changed="emit('changed')"
    />
  </div>
</template>

<style scoped>
.git-pop-history {
  display: flex;
  flex-direction: column;
  min-height: 0;
  margin: 0 -14px;
  padding: 0;
  gap: 0;
}

.git-history-search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  margin: 0 14px 6px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
}

.git-history-search:focus-within {
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.git-history-search-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.git-history-search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font);
  font-size: 12px;
}

.git-history-search-input::placeholder {
  color: var(--text-faint);
}

.git-history-search-input:focus {
  outline: none;
}

.git-history-status {
  margin: 0;
  padding: 0 14px 6px;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.git-history-scroll {
  min-height: 0;
  max-height: 252px;
  overflow-x: hidden;
  overflow-y: auto;
}

.git-history-state {
  margin: 0;
  padding: 2px 14px 12px;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.git-history-state.error {
  color: var(--danger);
}

.git-history-more {
  display: block;
  width: calc(100% - 28px);
  height: 30px;
  margin: 8px 14px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-history-more:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-history-more:disabled {
  opacity: 0.6;
}

.git-history-more:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

@media (max-width: 720px) {
  .git-history-search {
    height: 42px;
  }

  .git-history-search-input {
    font-size: 16px;
  }

  .git-history-status {
    font-size: 12px;
  }

  .git-history-scroll {
    max-height: 320px;
  }

  .git-history-state {
    font-size: 13px;
  }

  .git-history-more {
    height: 42px;
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-history-more {
    transition: none;
  }
}
</style>
