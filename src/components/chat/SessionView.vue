<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { openInExplorer } from "../../lib/api/files";
import { isTauri } from "../../lib/api/transport";
import { copyText } from "../../lib/modules/code-copy";
import { changeReviewScope, closeChangeReview } from "../../lib/modules/change-review-dialog";
import { exportSessionMarkdown } from "../../lib/modules/session-export-action";
import { forgetFolderSessions, refreshRecentSessions, reloadSession } from "../../lib/modules/session-manager";
import { resetSearch, searchOpen, selectedFeedText, toggleSearch } from "../../lib/modules/session-search";
import { settingsTabActive } from "../../lib/modules/settings-tab";
import { detectWorktreeRecord, type WorktreeRecord } from "../../lib/modules/worktrees";
import { requestSpecEdit } from "../../lib/modules/session-spec";
import { closeHandoffDialog, handoffDialogTabId } from "../../lib/modules/handoff-dialog";
import { closeRetroDialog, retroDialogTabId } from "../../lib/modules/retro-dialog";
import { capabilitiesDialogTabId, closeCapabilitiesDialog } from "../../lib/modules/capabilities-dialog";
import { closeNightDialog, nightDialogTabId } from "../../lib/modules/night-dialog";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ChangeReviewDialog from "./ChangeReviewDialog.vue";
import Composer from "./Composer.vue";
import MessageList from "./MessageList.vue";
import SessionGitControl from "./SessionGitControl.vue";
import ModelSwitcher from "./ModelSwitcher.vue";
import PermissionCard from "./PermissionCard.vue";
import PlanApprovalCard from "./PlanApprovalCard.vue";
import QuestionCard from "./QuestionCard.vue";
import QueuePanel from "./QueuePanel.vue";
import RetroDialog from "./RetroDialog.vue";
import CapabilitiesDialog from "./CapabilitiesDialog.vue";
import NightShiftDialog from "./NightShiftDialog.vue";
import SessionTitle from "./SessionTitle.vue";
import StatusBar from "./StatusBar.vue";
import TasksPanel from "./TasksPanel.vue";
import HandoffDialog from "./HandoffDialog.vue";
import { refreshFolderExists } from "../../lib/modules/session-folder";
import SessionFolderMissingBanner from "./SessionFolderMissingBanner.vue";
import SessionSpecCard from "./SessionSpecCard.vue";
import WorktreeDialog from "./WorktreeDialog.vue";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

const reloading = ref(false);
/** Ошибка перечитывания истории: лента остается прежней, сообщение у шапки. */
const reloadError = ref<string | null>(null);
let reloadErrorTimer: number | undefined;
/** Проводник есть только на машине с приложением: в браузере кнопка не нужна. */
const canOpenExplorer = isTauri();

const cwdTip = computed<TooltipContent>(() => ({
  description: "Копировать путь",
  lines: [props.tab.cwd],
}));
const specTip: TooltipContent = {
  title: "Задача сессии",
  description: "Цель, критерии приемки, ограничения",
};
const searchTip: TooltipContent = { title: "Поиск по сессии", keys: ["Ctrl+F"] };
const reloadTip = computed<TooltipContent>(() => ({
  title: "Обновить сессию",
  description: "Перечитать историю с диска",
  keys: ["Ctrl+R"],
  note: props.tab.busy ? "Идет ход: дождитесь его конца" : undefined,
}));
const exportTip = computed<TooltipContent>(() => ({
  title: "Экспортировать сессию в Markdown",
  keys: ["Ctrl+Shift+S"],
  note: exporting.value ? "Экспорт уже идет..." : undefined,
}));
const worktreeTip = computed<TooltipContent | null>(() => {
  const record = worktreeRecord.value;
  if (!record) return null;
  return {
    title: `Worktree ${record.branch}`,
    description: record.baseBranch ? `Базовая ветка: ${record.baseBranch}` : "Папка worktree сессии",
    note: "Клик - слить ветку в базовую или удалить папку",
  };
});

/** Сессия живет в worktree: вход в экран слияния и удаления в шапке.
 *  Запись ищем в localStorage и в самом git (сессия с другого устройства). */
const worktreeRecord = ref<WorktreeRecord | null>(null);
const worktreeDialogOpen = ref(false);
let worktreeDetectId = 0;

async function refreshWorktreeRecord(): Promise<void> {
  const requestId = ++worktreeDetectId;
  try {
    const record = await detectWorktreeRecord(props.tab.cwd);
    if (requestId === worktreeDetectId) worktreeRecord.value = record;
  } catch {
    if (requestId === worktreeDetectId) worktreeRecord.value = null;
  }
}

watch(
  () => props.tab.cwd,
  () => {
    void refreshWorktreeRecord();
  },
  { immediate: true },
);

function onWorktreeRemoved(): void {
  worktreeDialogOpen.value = false;
  worktreeRecord.value = null;
  // Папки worktree больше нет: закрываем ее вкладки и убираем сессии из списка.
  void forgetFolderSessions(props.tab.cwd);
}

/** Короткая подпись у пути: копирование или ошибка открытия папки, гаснет сама. */
const cwdNotice = ref<{ text: string; error: boolean } | null>(null);
let cwdNoticeTimer: number | undefined;

function showCwdNotice(text: string | null, error = false): void {
  window.clearTimeout(cwdNoticeTimer);
  cwdNotice.value = text === null ? null : { text, error };
  if (text === null) return;
  cwdNoticeTimer = window.setTimeout(() => {
    cwdNotice.value = null;
  }, 2000);
}

async function copyPath(): Promise<void> {
  if (!(await copyText(props.tab.cwd))) return;
  showCwdNotice("Путь скопирован");
}

onBeforeUnmount(() => window.clearTimeout(cwdNoticeTimer));

/** Итог экспорта: короткая подпись у шапки, ошибка красным. */
const exportStatus = ref<{ text: string; error: boolean } | null>(null);
const exporting = ref(false);
let exportStatusTimer: number | undefined;

function showExportStatus(text: string | null, error = false): void {
  window.clearTimeout(exportStatusTimer);
  exportStatus.value = text === null ? null : { text, error };
  if (text === null) return;
  exportStatusTimer = window.setTimeout(() => {
    exportStatus.value = null;
  }, 3000);
}

/** Экспорт переписки в Markdown: в окне диалог сохранения, в браузере скачивание. */
async function exportSession(): Promise<void> {
  if (exporting.value) return;
  exporting.value = true;
  showExportStatus(null);
  try {
    const result = await exportSessionMarkdown(props.tab);
    if (result === "cancelled") return;
    showExportStatus(result === "saved" ? "Файл сохранен" : "Скачивание начато");
  } catch (error) {
    showExportStatus(error instanceof Error ? error.message : "Не удалось сохранить файл", true);
  } finally {
    exporting.value = false;
  }
}

onBeforeUnmount(() => window.clearTimeout(exportStatusTimer));

/** Ctrl+Shift+S - "сохранить как" для переписки, Ctrl+R - перечитать историю
 *  (как кнопка обновления); в настройках и чужих полях ввода молчат. */
function onSessionKeydown(event: KeyboardEvent): void {
  const withModifier = (event.ctrlKey || event.metaKey) && !event.altKey;
  const exportRequested = withModifier && event.shiftKey && event.code === "KeyS";
  const reloadRequested = withModifier && !event.shiftKey && event.code === "KeyR";
  if (!exportRequested && !reloadRequested) return;
  // В браузере Ctrl+R остается обновлению страницы, в окне Tauri - сессии.
  if (reloadRequested && !isTauri()) return;
  event.preventDefault();
  if (settingsTabActive.value) {
    if (reloadRequested) void refreshRecentSessions();
    return;
  }
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "SELECT")
  ) {
    return;
  }
  if (exportRequested) void exportSession();
  else void reload();
}

onMounted(() => window.addEventListener("keydown", onSessionKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onSessionKeydown));

// Папку сессии могли удалить вне Onto (worktree убрали в терминале или
// вручную): проверяем при открытии и при возврате фокуса в окно.
function onFolderCheckFocus(): void {
  void refreshFolderExists(props.tab.cwd);
}
watch(
  () => props.tab.cwd,
  (cwd) => {
    void refreshFolderExists(cwd);
  },
  { immediate: true },
);
onMounted(() => window.addEventListener("focus", onFolderCheckFocus));
onBeforeUnmount(() => window.removeEventListener("focus", onFolderCheckFocus));

// Поиск относится к конкретной сессии: при смене вкладки он закрывается.
watch(() => props.tab.id, () => resetSearch());
onBeforeUnmount(() => resetSearch());

// Клик по кнопке поиска схлопывает выделение до обработчика click,
// поэтому запоминаем его на mousedown, пока текст еще выделен.
let pendingSearchSelection = "";

function onSearchMouseDown(): void {
  pendingSearchSelection = selectedFeedText();
}

function onSearchToggle(): void {
  const selected = pendingSearchSelection;
  pendingSearchSelection = "";
  toggleSearch(selected);
}

/** Открывает рабочий каталог сессии в системном проводнике. */
function openFolder(): void {
  void openInExplorer(props.tab.cwd).catch((error: unknown) => {
    console.error("[onto] Не удалось открыть папку:", error);
    showCwdNotice("Не удалось открыть папку", true);
  });
}

/** Перечитывает историю с диска: подхватывает параллельные изменения из терминала. */
async function reload(): Promise<void> {
  if (reloading.value) return;
  reloading.value = true;
  reloadError.value = null;
  try {
    const loaded = await reloadSession(props.tab.id);
    if (!loaded) {
      reloadError.value = "Не удалось обновить сессию";
      window.clearTimeout(reloadErrorTimer);
      reloadErrorTimer = window.setTimeout(() => {
        reloadError.value = null;
      }, 4000);
    }
  } finally {
    reloading.value = false;
  }
}
</script>

<template>
  <section class="session-view">
    <header class="session-header">
      <div class="session-info">
        <SessionTitle :tab="tab" />
        <div class="cwd-row">
          <button
            class="session-cwd"
            v-tooltip="cwdTip"
            @click="copyPath"
          >
            {{ tab.cwd }}
          </button>
          <span v-if="cwdNotice" class="path-copied" :class="{ error: cwdNotice.error }" role="status">
            {{ cwdNotice.text }}
          </span>
          <button
            v-if="canOpenExplorer"
            class="open-cwd"
            v-tooltip="{ description: 'Открыть папку в проводнике' }"
            @click="openFolder"
          >
            <Icon class="row-icon" name="folderOpen" :size="12" />
          </button>
        </div>
      </div>
      <div class="session-actions">
        <span
          v-if="exportStatus"
          class="export-status"
          :class="{ error: exportStatus.error }"
          role="status"
        >
          {{ exportStatus.text }}
        </span>
        <span v-if="reloadError" class="reload-error" role="status">{{ reloadError }}</span>
        <SessionGitControl :tab="tab" />
        <ModelSwitcher :tab="tab" />
        <button
          class="spec-toggle"
          v-tooltip="specTip"
          aria-label="Задача сессии"
          @click="requestSpecEdit"
        >
          <Icon name="pin" :size="14" />
        </button>
        <button
          v-if="worktreeRecord"
          class="worktree-toggle"
          v-tooltip="worktreeTip"
          aria-label="Worktree сессии"
          :aria-expanded="worktreeDialogOpen"
          aria-haspopup="dialog"
          @click="worktreeDialogOpen = true"
        >
          <Icon name="gitBranch" :size="14" />
        </button>
        <button
          class="search-toggle"
          :class="{ active: searchOpen }"
          v-tooltip="searchTip"
          aria-keyshortcuts="Control+F"
          :aria-expanded="searchOpen"
          @mousedown="onSearchMouseDown"
          @click="onSearchToggle"
        >
          <Icon name="search" :size="14" />
        </button>
        <button
          class="reload"
          :class="{ spinning: reloading }"
          :disabled="tab.busy"
          v-tooltip="reloadTip"
          aria-keyshortcuts="Control+R"
          @click="reload"
        >
          <Icon name="refresh" :size="14" />
        </button>
        <button
          class="export-toggle"
          :disabled="exporting"
          v-tooltip="exportTip"
          aria-keyshortcuts="Control+Shift+S"
          @click="exportSession"
        >
          <Icon name="download" :size="14" />
        </button>
      </div>
    </header>
    <SessionSpecCard :key="`spec-${tab.id}`" :tab="tab" />
    <SessionFolderMissingBanner :cwd="tab.cwd" />
    <!-- Свой экземпляр ленты на вкладку: состояние карточек и прокрутки
         не переезжает между сессиями, окно рендера стартует с хвоста. -->
    <MessageList :key="tab.id" :tab="tab" />
    <QuestionCard
      v-if="tab.pendingPermission?.toolName === 'AskUserQuestion'"
      :key="tab.pendingPermission.requestId"
      :tab="tab"
    />
    <PlanApprovalCard
      v-else-if="tab.pendingPermission?.toolName === 'ExitPlanMode'"
      :key="tab.pendingPermission.requestId"
      :tab="tab"
    />
    <PermissionCard v-else-if="tab.pendingPermission" :tab="tab" />
    <TasksPanel :tab="tab" />
    <QueuePanel :tab-id="tab.id" :items="tab.queued" />
    <Composer :tab="tab" />
    <StatusBar :tab="tab" />
    <ChangeReviewDialog
      v-if="changeReviewScope && changeReviewScope.tabId === tab.id"
      :tab="tab"
      :scope="changeReviewScope"
      @close="closeChangeReview"
    />
    <WorktreeDialog
      v-if="worktreeDialogOpen"
      :tab="tab"
      :record="worktreeRecord"
      @close="worktreeDialogOpen = false"
      @removed="onWorktreeRemoved"
    />
    <HandoffDialog
      v-if="handoffDialogTabId === tab.id"
      :tab-id="tab.id"
      @close="closeHandoffDialog"
    />
    <RetroDialog v-if="retroDialogTabId === tab.id" :tab-id="tab.id" @close="closeRetroDialog" />
    <CapabilitiesDialog
      v-if="capabilitiesDialogTabId === tab.id"
      :tab-id="tab.id"
      @close="closeCapabilitiesDialog"
    />
    <NightShiftDialog
      v-if="nightDialogTabId === tab.id"
      :tab-id="tab.id"
      @close="closeNightDialog"
    />
  </section>
</template>

<style scoped>
.session-view {
  /* Контейнер для адаптивных правил потомков: по его ширине прячутся
     мини-карта, чипы статус-бара и подсказки инструментов. */
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.session-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--border);
  background: transparent;
}

.session-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.cwd-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.session-cwd {
  min-width: 0;
  /* Вертикальный padding с отрицательным отступом: мишень 24px без роста шапки. */
  padding: 4px 0;
  margin: -4px 0;
  border: none;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
  cursor: pointer;
  transition: color 0.15s ease;
}

.session-cwd:hover {
  color: var(--text);
}

.path-copied {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--green);
}

.path-copied.error {
  color: var(--danger);
}

/* Иконка проводника у пути: видна только при наведении на строку пути.
   Квадратная кнопка центрует иконку ровно по середине строки пути, а
   row-icon опускает ее на пиксель к оптическому центру текста. */
.open-cwd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-faint);
  opacity: 0;
  transition:
    opacity 0.15s ease,
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.cwd-row:hover .open-cwd,
.open-cwd:focus-visible {
  opacity: 1;
}

.open-cwd:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.open-cwd:active {
  transform: scale(0.9);
}

.session-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.reload-error {
  color: var(--danger);
  font-size: 12px;
}

.export-status {
  color: var(--green);
  font-size: 12px;
  white-space: nowrap;
}

.export-status.error {
  color: var(--danger);
}

/* Иконки-действия одной высоты с текстовыми чипами ветки и модели: ряд
   шапки читается как «сначала значения, потом действия». */
.reload,
.search-toggle,
.export-toggle,
.worktree-toggle,
.spec-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 10px;
  color: var(--text-faint);
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease,
    opacity 0.15s ease,
    transform 0.12s ease;
}

.reload:hover:not(:disabled),
.search-toggle:hover,
.export-toggle:hover:not(:disabled),
.worktree-toggle:hover,
.spec-toggle:hover {
  color: var(--text);
  background: var(--surface-high);
  border-color: var(--border);
}

.reload:not(:disabled):active,
.search-toggle:active,
.export-toggle:not(:disabled):active,
.worktree-toggle:active,
.spec-toggle:active {
  transform: scale(0.9);
}

.reload:disabled,
.export-toggle:disabled {
  opacity: 0.4;
  cursor: default;
}

/* Открытый поиск подсвечен акцентом, как активный переключатель. */
.search-toggle.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.reload.spinning :deep(svg) {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .session-header {
    gap: 8px;
    padding: 6px 10px 6px 12px;
  }

  .session-info {
    gap: 0;
  }

  /* Путь - кнопка копирования: на тач-экране площадка не меньше 42px.
     Блочный бокс нужен, чтобы длинный путь обрезался многоточием. */
  .session-cwd {
    display: block;
    padding: 0;
    margin: 0;
    line-height: 42px;
    font-size: 12px;
  }

  .session-actions {
    gap: 2px;
  }

  .reload,
  .search-toggle,
  .export-toggle,
  .worktree-toggle,
  .spec-toggle {
    justify-content: center;
    min-width: 42px;
    min-height: 42px;
    padding: 10px;
    border-radius: 10px;
  }

  /* На телефоне перечитывание истории уступает место поиску и экспорту:
     четыре кнопки в шапке сжимали имя сессии до пары букв. */
  .reload {
    display: none;
  }

  .reload svg,
  .search-toggle svg,
  .export-toggle svg,
  .worktree-toggle svg,
  .spec-toggle svg {
    width: 17px;
    height: 17px;
  }

  /* Подпись экспорта на телефоне не сжимает шапку, а всплывает под ней. */
  .session-header {
    position: relative;
  }

  .export-status {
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

  /* Проводник только в окне Tauri: там наведение есть, а на узком окне
     кнопка получает мишень 42px с прежним местом в строке. */
  .open-cwd {
    width: 42px;
    height: 42px;
    margin: -11px -6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .open-cwd:active,
  .reload:not(:disabled):active,
  .search-toggle:active,
  .export-toggle:not(:disabled):active,
  .worktree-toggle:active,
  .spec-toggle:active {
    transform: none;
  }

  .reload.spinning :deep(svg) {
    animation: none;
  }
}
</style>
