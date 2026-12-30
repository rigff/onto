<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue";
import type { ComponentPublicInstance } from "vue";

import { describeError } from "../../lib/api/call";
import { openInExplorer } from "../../lib/api/files";
import { isTauri } from "../../lib/api/transport";
import { sidebarFocusRequest, useSidebarVisibility } from "../../lib/composables/useSidebarVisibility";
import { groupSessionsByFolder } from "../../lib/modules/session-groups";
import { hasComposerDraft } from "../../lib/modules/composer-drafts";
import { openQuickSwitcher } from "../../lib/modules/quick-switcher";
import { tabStatus, type TabStatus } from "../../lib/modules/tab-status";
import { formatSessionMoment } from "../../lib/modules/timestamps";
import { focusComposer } from "../../lib/modules/ui-focus";
import { openFolderPresetDialog } from "../../lib/modules/folder-presets";
import { openSettingsTab } from "../../lib/modules/settings-tab";
import { createWorktreeSession } from "../../lib/modules/worktrees";
import {
  createSession,
  openSession,
  recentSessions,
  refreshRecentSessions,
  renameSession,
  sessionsRefreshError,
  sessionsRefreshing,
  tabs,
} from "../../lib/modules/session-manager";
import { sessionDisplayTitle } from "../../lib/modules/session-titles";
import type { SessionMeta } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import DeleteSessionDialog from "./DeleteSessionDialog.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

/** Поиск по сессиям: поле раскрывается кнопкой в шапке и сворачивается
 *  повторным кликом или Esc, чтобы не висеть в панели без надобности. */
const filterQuery = ref("");
const filterOpen = ref(false);
const filterInput = ref<HTMLInputElement | null>(null);
const filterButton = ref<HTMLButtonElement | null>(null);
const filterActive = computed(() => filterQuery.value.trim().length > 0);

async function openFilter(): Promise<void> {
  filterOpen.value = true;
  await nextTick();
  filterInput.value?.focus();
}

/** Закрытие убирает и запрос: иначе список остался бы отфильтрованным. */
function closeFilter(): void {
  filterOpen.value = false;
  filterQuery.value = "";
}

function toggleFilter(): void {
  if (filterOpen.value) {
    closeFilter();
    return;
  }
  void openFilter();
}

function clearFilter(): void {
  filterQuery.value = "";
  filterInput.value?.focus();
}

/** Первая (самая свежая) сессия среди найденных: ее открывает Enter. */
function firstFilteredSession(): SessionMeta | null {
  return groups.value[0]?.sessions[0] ?? null;
}

function focusFirstFoundRow(): void {
  const first = visibleRows().find((row) => row.classList.contains("session-open"));
  first?.focus();
}

/** В поле поиска: Esc чистит запрос (пустое поле сворачивает поиск),
 *  Enter открывает первую находку, стрелка вниз переводит фокус в список. */
function onFilterKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    if (filterActive.value) {
      clearFilter();
      return;
    }
    closeFilter();
    filterButton.value?.focus();
    return;
  }
  if (event.key === "Enter" || event.key === "ArrowDown") {
    if (event.key === "Enter" && !filterActive.value) return;
    if (!firstFilteredSession()) return;
    event.preventDefault();
    if (event.key === "Enter") {
      const first = firstFilteredSession();
      if (first) openFromList(first);
      return;
    }
    void nextTick(focusFirstFoundRow);
  }
}

/** Сессии, сгруппированные по папке; внутри и между группами - по времени. */
const groups = computed(() => {
  const query = filterQuery.value.trim().toLowerCase();
  const visible = query
    ? recentSessions.value.filter(
        (session) =>
          sessionDisplayTitle(session.id, session.title).toLowerCase().includes(query) ||
          session.cwd.toLowerCase().includes(query),
      )
    : recentSessions.value;
  return groupSessionsByFolder(visible);
});

/** Статус сессии для точки в строке: строится по открытым вкладкам. */
const statusBySession = computed(() => {
  const map = new Map<string, TabStatus>();
  for (const tab of tabs) map.set(tab.id, tabStatus(tab));
  return map;
});

function sessionStatus(session: SessionMeta): TabStatus | null {
  return statusBySession.value.get(session.id) ?? null;
}

/** Статус папки: самый срочный из статусов ее сессий, тем же порядком, что
 *  у вкладки, - вопрос, работа, ошибка, завершенный ход. */
type GroupAlertStatus = Exclude<TabStatus, "idle">;

const GROUP_ALERT_PRIORITY: readonly GroupAlertStatus[] = ["question", "working", "error", "done"];
const GROUP_ALERT_TITLES: Record<GroupAlertStatus, string> = {
  question: "Есть сессия, ждущая ответа",
  working: "Есть работающая сессия",
  error: "В папке есть сессия с ошибкой",
  done: "В папке есть завершенная сессия",
};

function groupAlert(cwd: string): GroupAlertStatus | null {
  const group = groups.value.find((item) => item.cwd === cwd);
  let alert: GroupAlertStatus | null = null;
  for (const session of group?.sessions ?? []) {
    const status = statusBySession.value.get(session.id);
    if (!status || status === "idle") continue;
    if (alert === null || GROUP_ALERT_PRIORITY.indexOf(status) < GROUP_ALERT_PRIORITY.indexOf(alert)) {
      alert = status;
    }
  }
  return alert;
}

function groupAlertTitle(cwd: string): string {
  const alert = groupAlert(cwd);
  return alert ? GROUP_ALERT_TITLES[alert] : "";
}

/** Проводник есть только на машине с приложением: в браузере кнопки нет. */
const canOpenExplorer = isTauri();
// Группы по умолчанию свернуты; раскрытые папки запоминаются между запусками.
const EXPANDED_GROUPS_KEY = "onto.expanded-groups";

function loadExpandedGroups(): Record<string, boolean> {
  try {
    const parsed = JSON.parse(localStorage.getItem(EXPANDED_GROUPS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return {};
    const saved: Record<string, boolean> = {};
    for (const item of parsed) {
      if (typeof item === "string" && item) saved[item] = true;
    }
    return saved;
  } catch {
    return {};
  }
}

const expandedGroups = reactive<Record<string, boolean>>(loadExpandedGroups());

watch(expandedGroups, (groups) => {
  try {
    localStorage.setItem(
      EXPANDED_GROUPS_KEY,
      JSON.stringify(Object.keys(groups).filter((cwd) => groups[cwd] === true)),
    );
  } catch {
    // Переполнение хранилища не критично: раскрытие просто не запомнится.
  }
});
const pendingDelete = ref<SessionMeta | null>(null);

// Ручное переименование прямо в списке: Enter/blur сохраняют, Esc отменяет.
const editingId = ref<string | null>(null);
const draftTitle = ref("");

let renameSelectPending = false;
let renameSelectJustSet = false;

function beginRename(session: SessionMeta): void {
  editingId.value = session.id;
  draftTitle.value = sessionDisplayTitle(session.id, session.title);
  renameSelectPending = true;
}

function captureRenameInput(element: Element | ComponentPublicInstance | null): void {
  if (!(element instanceof HTMLInputElement)) return;
  element.focus();
  // Выделяем текст только в момент появления поля: ref-колбэк вызывается
  // на каждый ререндер, и повторный select() съедал бы ввод по букве.
  if (renameSelectPending) {
    renameSelectPending = false;
    // На следующем кадре: хвост двойного клика может попасть уже по полю
    // и поставить каретку, сняв выделение.
    requestAnimationFrame(() => {
      element.select();
      renameSelectJustSet = true;
    });
  }
}

/** Первый mousedown по полю - хвост двойного клика по строке: выделение
 *  сохраняем; следующий клик уже ставит каретку как обычно. */
function onRenameMouseDown(event: MouseEvent): void {
  if (!renameSelectJustSet) return;
  renameSelectJustSet = false;
  event.preventDefault();
}

function commitRename(): void {
  const sessionId = editingId.value;
  editingId.value = null;
  if (sessionId) renameSession(sessionId, draftTitle.value);
}

function cancelRename(): void {
  editingId.value = null;
}

function isExpanded(cwd: string): boolean {
  return expandedGroups[cwd] === true;
}

/** Пока идет поиск, найденные группы раскрыты: иначе совпадения не видны. */
function isGroupVisibleExpanded(cwd: string): boolean {
  return filterActive.value || isExpanded(cwd);
}

function toggleGroup(cwd: string, event?: MouseEvent): void {
  if (event?.shiftKey) {
    // Shift+клик раскрывает или сворачивает все папки разом, как у групп ленты.
    const expandAll = !isExpanded(cwd);
    for (const group of groups.value) expandedGroups[group.cwd] = expandAll;
    return;
  }
  expandedGroups[cwd] = !isExpanded(cwd);
}

/** Открывает папку группы в системном проводнике. */
function openGroupFolder(cwd: string): void {
  void openInExplorer(cwd).catch((error: unknown) => {
    console.error("[onto] Не удалось открыть папку:", error);
  });
}

/** Редактор пресета папки: модель, режим, автопилот и стартовый промпт. */
function openGroupPreset(cwd: string): void {
  openFolderPresetDialog(cwd);
}

/** Создает новую сессию в папке группы и ставит фокус в поле ввода. */
function createGroupSession(cwd: string): void {
  closeDrawer();
  void createSession(cwd).then(() => focusComposer());
}

/** Подпись у шапки панели: ход создания worktree или его ошибка. */
const worktreeNotice = ref<{ text: string; error: boolean } | null>(null);
let worktreeNoticeTimer: number | undefined;

function showWorktreeNotice(text: string | null, error = false): void {
  window.clearTimeout(worktreeNoticeTimer);
  worktreeNotice.value = text === null ? null : { text, error };
  if (text === null) return;
  worktreeNoticeTimer = window.setTimeout(
    () => {
      worktreeNotice.value = null;
    },
    error ? 9000 : 2500,
  );
}

/** Новая сессия в отдельном worktree: своя ветка и папка рядом с репозиторием. */
function createGroupWorktree(cwd: string): void {
  if (worktreeNotice.value && !worktreeNotice.value.error) return;
  showWorktreeNotice("Создаю worktree…");
  closeDrawer();
  void createWorktreeSession(cwd)
    .then(() => showWorktreeNotice(null))
    .catch((error: unknown) => showWorktreeNotice(describeError(error), true));
}

// На телефоне панель - шторка поверх сессии: выбор закрывает ее сразу.
const { closeDrawer, compactViewport, sidebarVisible } = useSidebarVisibility();

/** Настройки из шторки: на узком окне шестеренка живет здесь. */
function openSettings(): void {
  closeDrawer();
  openSettingsTab();
}

/** Открывает сессию из списка и убирает шторку панели. */
function openFromList(session: SessionMeta): void {
  closeDrawer();
  void openSession(session);
}

const fullDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Полная дата для подсказки: в строке видно только время или короткий день. */
function fullDate(timestampMs: number): string {
  return fullDateFormatter.format(new Date(timestampMs));
}

/** Дата без деталей: сегодня - время, иначе день и месяц. */
function formattedDate(timestampMs: number): string {
  return formatSessionMoment(timestampMs);
}

function isOpen(session: SessionMeta): boolean {
  return tabs.some((tab) => tab.id === session.id);
}

// Клавиатурная навигация: Ctrl+Shift+E переводит фокус на панель, стрелки
// ходят по видимым строкам (заголовки групп и сессии раскрытых групп).
const panelElement = ref<HTMLElement | null>(null);

function visibleRows(): HTMLElement[] {
  const panel = panelElement.value;
  if (!panel) return [];
  return Array.from(panel.querySelectorAll<HTMLElement>(".group-header, .session-open")).filter(
    (row) => !row.closest(".group-fold-leave-active"),
  );
}

function focusRow(row: HTMLElement | undefined): void {
  if (!row) return;
  row.focus();
  row.scrollIntoView({ block: "nearest" });
}

function focusPanel(): void {
  const panel = panelElement.value;
  if (!panel) return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    panel.contains(active) &&
    active.matches(".group-header, .session-open")
  ) {
    return;
  }
  focusRow(visibleRows()[0]);
}

watch(sidebarFocusRequest, async () => {
  await nextTick();
  focusPanel();
});

// Шторка на узком окне: при открытии фокус уходит в панель, Tab по ней
// замыкается (см. onKeydown), Esc закрывает шторку в App.vue.
watch([compactViewport, sidebarVisible], async ([compact, visible]) => {
  if (compact && visible) {
    await nextTick();
    focusPanel();
  }
});

onMounted(() => {
  // Панель могла только что смонтироваться из скрытого состояния по хоткею.
  if (sidebarFocusRequest.value > 0) void nextTick().then(focusPanel);
  // Шторка на узком окне монтируется заново при каждом открытии (v-if):
  // фокус сразу переходит в панель.
  else if (compactViewport.value && sidebarVisible.value) void nextTick().then(focusPanel);
});

/** Стрелки: ход по строкам, вправо/влево - раскрыть/свернуть группу. */
function onKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === "Tab" && compactViewport.value) {
    // Шторка модальная: фокус не уходит в перекрытую сессию под ней.
    const focusable = Array.from(
      panelElement.value?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex='-1'])",
      ) ?? [],
    ).filter((element) => element.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
    return;
  }
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
  const rows = visibleRows();
  if (rows.length === 0) return;
  const currentIndex = rows.findIndex((row) => row === document.activeElement);
  const current = currentIndex >= 0 ? rows[currentIndex] : undefined;
  const moveTo = (index: number): void => {
    event.preventDefault();
    focusRow(rows[Math.min(rows.length - 1, Math.max(0, index))]);
  };

  if (event.key === "ArrowDown") {
    moveTo(currentIndex < 0 ? 0 : currentIndex + 1);
    return;
  }
  if (event.key === "ArrowUp") {
    moveTo(currentIndex < 0 ? rows.length - 1 : currentIndex - 1);
    return;
  }
  if (event.key === "Home") {
    moveTo(0);
    return;
  }
  if (event.key === "End") {
    moveTo(rows.length - 1);
    return;
  }
  if (!current) return;
  if (event.key === "Enter" && current.classList.contains("session-open")) {
    // Клавиатурное открытие сессии переводит фокус в поле ввода сообщения,
    // чтобы сразу можно было писать запрос.
    event.preventDefault();
    current.click();
    focusComposer();
    return;
  }
  if (current.classList.contains("session-open") && event.key === "F2") {
    event.preventDefault();
    current.closest(".session-item")?.querySelector<HTMLElement>(".session-rename")?.click();
    return;
  }
  if (current.classList.contains("session-open") && event.key === "Delete") {
    event.preventDefault();
    current.closest(".session-item")?.querySelector<HTMLElement>(".session-delete")?.click();
    return;
  }
  if (event.key === "ArrowRight") {
    if (!current.classList.contains("group-header")) return;
    event.preventDefault();
    if (current.getAttribute("aria-expanded") !== "true") {
      current.click();
      return;
    }
    focusRow(current.closest(".group")?.querySelector<HTMLElement>(".session-open") ?? undefined);
    return;
  }
  if (event.key === "ArrowLeft") {
    if (current.classList.contains("group-header")) {
      if (current.getAttribute("aria-expanded") === "true") {
        event.preventDefault();
        current.click();
      }
      return;
    }
    event.preventDefault();
    focusRow(current.closest(".group")?.querySelector<HTMLElement>(".group-header") ?? undefined);
  }
}
</script>

<template>
  <aside ref="panelElement" class="sidebar" @keydown="onKeydown">
    <div class="sidebar-header">
      <span class="sidebar-title">Сессии</span>
      <div class="sidebar-header-actions">
        <button
          ref="filterButton"
          class="sidebar-filter-toggle"
          :class="{ active: filterOpen }"
          v-tooltip="'Поиск по сессиям'"
          aria-label="Поиск по сессиям"
          :aria-expanded="filterOpen"
          aria-controls="sidebar-filter"
          @click="toggleFilter"
        >
          <Icon name="filter" :size="14" />
        </button>
        <button
          class="sidebar-search"
          v-tooltip="'Перейти к сессии (Ctrl+P)'"
          aria-label="Перейти к сессии"
          @click="openQuickSwitcher()"
        >
          <Icon name="search" :size="14" />
        </button>
        <button
          v-if="compactViewport"
          class="sidebar-settings"
          v-tooltip="'Настройки'"
          @click="openSettings"
        >
          <Icon name="settings" :size="14" />
        </button>
        <button
          class="refresh"
          :class="{ spinning: sessionsRefreshing }"
          :disabled="sessionsRefreshing"
          v-tooltip="'Обновить список'"
          @click="refreshRecentSessions"
        >
          <Icon name="refresh" :size="14" />
        </button>
        <button
          v-if="compactViewport"
          class="sidebar-close"
          v-tooltip="'Закрыть панель'"
          @click="closeDrawer"
        >
          <Icon name="x" :size="15" />
        </button>
      </div>
    </div>
    <p
      v-if="worktreeNotice"
      class="sidebar-worktree-notice"
      :class="{ error: worktreeNotice.error }"
      role="status"
    >
      {{ worktreeNotice.text }}
    </p>
    <div
      v-if="sessionsRefreshError"
      class="sidebar-error"
      role="status"
      v-tooltip="sessionsRefreshError"
    >
      <span>Не удалось обновить список</span>
      <button class="sidebar-retry" @click="refreshRecentSessions">Повторить</button>
    </div>
    <div v-if="filterOpen" id="sidebar-filter" class="sidebar-filter">
      <input
        ref="filterInput"
        v-model="filterQuery"
        class="sidebar-filter-input"
        placeholder="Поиск по сессиям"
        aria-label="Поиск по сессиям"
        @keydown="onFilterKeydown"
      />
      <button
        v-if="filterActive"
        class="sidebar-filter-clear"
        v-tooltip="'Очистить поиск (Esc)'"
        aria-label="Очистить поиск"
        @click="clearFilter"
      >
        <Icon name="x" :size="12" />
      </button>
    </div>
    <div class="session-list">
      <section v-for="group in groups" :key="group.cwd" class="group">
        <div class="group-row" :class="{ 'no-explorer': !canOpenExplorer }">
          <button
            class="group-header"
            v-tooltip="group.cwd"
            :aria-expanded="isGroupVisibleExpanded(group.cwd)"
            @click="toggleGroup(group.cwd, $event)"
          >
            <Icon
              class="group-chevron row-icon"
              name="chevron"
              :size="12"
              :rotate="isGroupVisibleExpanded(group.cwd) ? 90 : 0"
            />
            <span class="group-folder">{{ group.folder }}</span>
            <span
              v-if="groupAlert(group.cwd)"
              class="group-alert"
              :class="groupAlert(group.cwd)"
              v-tooltip="groupAlertTitle(group.cwd)"
            />
            <span class="group-count">{{ group.sessions.length }}</span>
          </button>
          <button
            class="group-preset"
            v-tooltip="'Пресет папки: модель, режим, автопилот и стартовый промпт'"
            aria-label="Пресет папки"
            @click.stop="openGroupPreset(group.cwd)"
          >
            <Icon name="sliders" :size="14" />
          </button>
          <button
            class="group-new"
            v-tooltip="'Новая сессия в этой папке'"
            @click.stop="createGroupSession(group.cwd)"
          >
            <Icon name="plus" :size="14" />
          </button>
          <button
            class="group-worktree"
            v-tooltip="'Новая сессия в worktree: своя ветка и папка, две сессии не мешают друг другу'"
            aria-label="Новая сессия в worktree"
            @click.stop="createGroupWorktree(group.cwd)"
          >
            <Icon name="gitBranch" :size="14" />
          </button>
          <button
            v-if="canOpenExplorer"
            class="group-open"
            v-tooltip="'Открыть папку в проводнике'"
            @click.stop="openGroupFolder(group.cwd)"
          >
            <Icon name="folderOpen" :size="14" />
          </button>
        </div>
        <Transition name="group-fold">
          <div v-if="isGroupVisibleExpanded(group.cwd)" class="group-sessions">
            <div class="group-sessions-inner">
              <div
                v-for="session in group.sessions"
                :key="session.id"
                class="session-item"
                :class="{ open: isOpen(session) }"
              >
                <input
                  v-if="editingId === session.id"
                  :ref="captureRenameInput"
                  v-model="draftTitle"
                  class="session-rename-input"
                  @keydown.enter.prevent="commitRename"
                  @keydown.esc.prevent="cancelRename"
                  @mousedown="onRenameMouseDown"
                  @blur="commitRename"
                />
                <template v-else>
                  <button
                    class="session-open"
                    v-tooltip="`${sessionDisplayTitle(session.id, session.title)} · Открыть сессию (двойной клик - переименовать)`"
                    @click="openFromList(session)"
                    @dblclick="beginRename(session)"
                  >
                    <span class="session-title-line">
                      <span
                        v-if="sessionStatus(session)"
                        class="session-dot"
                        :class="sessionStatus(session)"
                      />
                      <span class="session-title">{{ sessionDisplayTitle(session.id, session.title) }}</span>
                      <span
                        v-if="hasComposerDraft(session.id)"
                        class="session-draft"
                        role="img"
                        aria-label="Есть неотправленный черновик"
                        v-tooltip="'Есть неотправленный черновик'"
                      >
                        <Icon name="pencil" :size="11" />
                      </span>
                    </span>
                    <span class="session-meta" v-tooltip="fullDate(session.lastUpdatedMs)">{{ formattedDate(session.lastUpdatedMs) }}</span>
                  </button>
                  <button
                    class="session-rename"
                    v-tooltip="'Переименовать сессию (F2)'"
                    aria-keyshortcuts="F2"
                    @click.stop="beginRename(session)"
                  >
                    <Icon name="pencil" :size="14" />
                  </button>
                  <button
                    class="session-delete"
                    v-tooltip="'Удалить сессию с диска (Delete)'"
                    aria-keyshortcuts="Delete"
                    @click.stop="pendingDelete = session"
                  >
                    <Icon name="trash" :size="14" />
                  </button>
                </template>
              </div>
            </div>
          </div>
        </Transition>
      </section>
      <p v-if="groups.length === 0" class="sidebar-empty">
        {{ filterQuery.trim() ? "Ничего не найдено." : "Последних сессий пока нет: создайте новую кнопкой «+»." }}
      </p>
    </div>
    <Transition name="overlay-dialog">
      <DeleteSessionDialog v-if="pendingDelete" :session="pendingDelete" @close="pendingDelete = null" />
    </Transition>
  </aside>
</template>

<style scoped>
.sidebar {
  flex-shrink: 0;
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 20px;
  box-shadow: var(--glass-shadow);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
}

/* Ход создания worktree и его ошибка: короткая строка под шапкой панели. */
.sidebar-worktree-notice {
  margin: 6px 8px 0;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.sidebar-worktree-notice.error {
  border-color: var(--danger);
  background: var(--danger-soft);
  color: var(--text);
}

/* Подпись панели: спокойный обычный регистр с нейтральной точкой-маркером.
   Точка серая и без свечения: синяя мимикрировала под статус working. */
.sidebar-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
  color: var(--text-dim);
  font-size: 12px;
  letter-spacing: 0.01em;
}

.sidebar-title::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-faint);
}

.refresh,
.sidebar-search,
.sidebar-filter-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* Мишень 26x26: кнопка не должна быть меньше соседних в шапке. */
  padding: 6px;
  border-radius: 8px;
  background: transparent;
  border: none;
  color: var(--text-faint);
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    opacity 0.15s ease,
    transform 0.12s ease;
}

.refresh:hover:not(:disabled),
.sidebar-search:hover,
.sidebar-filter-toggle:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.refresh:not(:disabled):active,
.sidebar-search:active,
.sidebar-filter-toggle:active {
  transform: scale(0.9);
}

/* Открытый поиск по списку подсвечен, как активный переключатель. */
.sidebar-filter-toggle.active {
  color: var(--accent);
  background: var(--accent-soft);
}

.sidebar-header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.sidebar-settings,
.sidebar-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text-faint);
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.sidebar-settings:hover,
.sidebar-close:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.sidebar-settings:active,
.sidebar-close:active {
  transform: scale(0.9);
}

.refresh:disabled {
  opacity: 0.5;
  cursor: default;
}

.refresh.spinning svg {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Ошибка обновления списка: прежние сессии остаются, под шапкой - повтор. */
.sidebar-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--border);
  color: var(--danger);
  font-size: 12px;
}

.sidebar-retry {
  flex-shrink: 0;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-high);
  color: var(--text);
  font-size: 12px;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.sidebar-retry:hover {
  border-color: var(--border-strong);
}

.sidebar-retry:active {
  transform: scale(0.95);
}

.sidebar-filter {
  position: relative;
  padding: 6px 10px 2px;
}

.sidebar-filter-input {
  width: 100%;
  padding: 5px 30px 5px 8px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  outline: none;
  font-size: 13px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.sidebar-filter-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.sidebar-filter-input:focus {
  border-color: var(--accent);
}

.sidebar-filter-clear {
  position: absolute;
  top: 50%;
  right: 15px;
  transform: translateY(-42%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.sidebar-filter-clear:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.sidebar-filter-clear:active {
  transform: translateY(-42%) scale(0.9);
}

.session-list {
  overflow-y: auto;
  flex: 1;
  padding: 6px;
}

.group {
  display: flex;
  flex-direction: column;
}

/* Список сессий папки: строка сетки едет от 0fr к высоте содержимого,
   поэтому папка раскрывается и сворачивается плавно, без прыжка вёрстки. */
.group-sessions {
  display: grid;
  grid-template-rows: 1fr;
}

.group-sessions-inner {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow: hidden;
  padding-top: 2px;
}

.group-fold-enter-active,
.group-fold-leave-active {
  transition:
    grid-template-rows 0.22s cubic-bezier(0.2, 0.9, 0.3, 1),
    opacity 0.16s ease;
}

.group-fold-enter-from,
.group-fold-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}

.group + .group {
  margin-top: 6px;
}

.group-row {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}

.group-header {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  gap: 6px;
  padding: 5px 6px;
  background: transparent;
  border: none;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
  /* Запас по высоте строки: при line-height 1 overflow: hidden у подписи
     обрезал нижние выносные элементы букв (p, g, y). */
  line-height: 1.4;
  text-align: left;
  transition: color 0.15s ease, padding-right 0.15s ease;
}

/* При наведении на папку содержимое строки уступает место справа кнопкам
   новой сессии и проводника: счетчик сдвигается вместе с текстом, не
   наезжая на название папки. */
.group-row:hover .group-header,
.group-row:has(.group-preset:focus-visible) .group-header,
.group-row:has(.group-new:focus-visible) .group-header,
.group-row:has(.group-worktree:focus-visible) .group-header,
.group-row:has(.group-open:focus-visible) .group-header {
  padding-right: 114px;
}

.group-row.no-explorer:hover .group-header,
.group-row.no-explorer:has(.group-preset:focus-visible) .group-header,
.group-row.no-explorer:has(.group-new:focus-visible) .group-header,
.group-row.no-explorer:has(.group-worktree:focus-visible) .group-header {
  padding-right: 88px;
}
.group-preset,
.group-new,
.group-worktree,
.group-open {
  position: absolute;
  top: 50%;
  display: inline-flex;
  align-items: center;
  padding: 5px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text-faint);
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%) scale(0.85);
  transition: opacity 0.15s ease, transform 0.15s ease, color 0.15s ease, background 0.15s ease;
}

.group-open {
  right: 4px;
}

.group-new {
  right: 32px;
}

.group-worktree {
  right: 60px;
}

.group-preset {
  right: 88px;
}

.group-row:hover .group-preset,
.group-row:hover .group-new,
.group-row:hover .group-worktree,
.group-row:hover .group-open,
.group-row:has(.group-preset:focus-visible) .group-preset,
.group-row:has(.group-new:focus-visible) .group-new,
.group-row:has(.group-worktree:focus-visible) .group-worktree,
.group-row:has(.group-open:focus-visible) .group-open {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(-50%) scale(1);
}

.group-preset:hover,
.group-new:hover,
.group-worktree:hover,
.group-open:hover {
  color: var(--text);
  background: var(--hover-strong);
}

/* Без кнопки проводника (браузер) кнопки сдвигаются к самому краю. */
.group-row.no-explorer .group-new {
  right: 4px;
}

.group-row.no-explorer .group-worktree {
  right: 32px;
}

.group-row.no-explorer .group-preset {
  right: 60px;
}

.group-header:hover {
  color: var(--text);
}

/* Фокус с клавиатуры: строка выглядит выбранной, а не обведенной рамкой. */
.group-header:focus-visible,
.session-open:focus-visible {
  outline: none;
}

.group-header:focus-visible {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.session-item:has(.session-open:focus-visible) {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.group-chevron {
  color: var(--text-faint);
}

/* Строчные буквы визуально сидят ниже центра строки: поднимаем подпись
   к центру шеврона (иконка уже опущена на пиксель классом row-icon). */
.group-folder {
  position: relative;
  top: -1px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Точка у папки повторяет цвета статусов сессий: ждет ответа, идет работа,
   ошибка или ход завершен. */
.group-alert {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.group-alert.working {
  background: var(--accent);
}

.group-alert.question {
  background: var(--warning);
}

.group-alert.error {
  background: var(--danger);
}

.group-alert.done {
  background: var(--green);
}

/* Цифры по центру капсулы: line-height равен высоте, а не flex-центровка
   (иначе цифры съезжают ниже середины кружка). */
.group-count {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--surface-high);
  color: var(--text-faint);
  font-weight: 400;
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.session-item {
  display: flex;
  align-items: center;
  border-radius: 8px;
  transition: background-color 0.15s ease, box-shadow 0.15s ease;
}

.session-item:hover {
  background: var(--hover);
}

.session-item.open {
  background: var(--accent-soft);
}

.session-open {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 4px 7px 22px;
  background: transparent;
  border: none;
  text-align: left;
}

.session-rename,
.session-delete {
  display: inline-flex;
  padding: 6px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text-faint);
  opacity: 0;
  transition:
    opacity 0.15s ease,
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.session-rename:active,
.session-delete:active {
  transform: scale(0.9);
}

.session-item:hover .session-rename,
.session-item:hover .session-delete,
.session-item:has(.session-open:focus-visible) .session-rename,
.session-item:has(.session-open:focus-visible) .session-delete,
.session-item:has(.session-rename:focus-visible) .session-rename,
.session-item:has(.session-rename:focus-visible) .session-delete,
.session-item:has(.session-delete:focus-visible) .session-rename,
.session-item:has(.session-delete:focus-visible) .session-delete {
  opacity: 1;
}

.session-rename:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.session-rename-input {
  flex: 1;
  min-width: 0;
  margin: 3px 4px 3px 18px;
  padding: 5px 8px;
  background: var(--bg);
  border: 1px solid var(--accent);
  border-radius: 6px;
  outline: none;
  font-size: 13px;
}

.session-delete {
  margin-right: 4px;
}

.session-delete:hover {
  color: var(--danger);
  background: var(--danger-soft);
}

.session-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* Точка статуса сессии, как у вкладок: видна у открытых сессий. */
.session-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-faint);
}

.session-dot.working {
  background: var(--accent);
}

.session-dot.question {
  background: var(--warning);
}

.session-dot.done {
  background: var(--green);
}

.session-dot.error {
  background: var(--danger);
}

.session-title {
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Карандаш черновика, как на вкладке: видно, в какой сессии недописано. */
.session-draft {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--text-faint);
}

.session-meta {
  color: var(--text-faint);
  font-size: 12px;
}

.sidebar-empty {
  color: var(--text-faint);
  font-size: 13px;
  padding: 10px 14px;
  margin: 0;
}

@media (max-width: 720px) {
  .sidebar-header {
    padding: 8px 8px 8px 14px;
  }

  .sidebar-title {
    gap: 8px;
    font-size: 15px;
  }

  .sidebar-title::before {
    width: 7px;
    height: 7px;
  }

  .refresh,
  .sidebar-search {
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    border-radius: 10px;
  }

  .refresh svg,
  .sidebar-search svg {
    width: 17px;
    height: 17px;
  }

  /* На телефоне шапка и без того тесная: фильтр списка открывается
     быстрым переходом из кнопки поиска. */
  .sidebar-filter-toggle {
    display: none;
  }

  .sidebar-settings,
  .sidebar-close {
    justify-content: center;
    width: 42px;
    height: 42px;
    border-radius: 10px;
  }

  .sidebar-settings svg,
  .sidebar-close svg {
    width: 17px;
    height: 17px;
  }

  .sidebar-filter-input {
    min-height: 42px;
    padding-right: 48px;
    font-size: 16px;
  }

  .sidebar-filter-clear {
    right: 13px;
    width: 42px;
    height: 42px;
    border-radius: 10px;
  }

  .sidebar-error {
    padding: 8px 14px;
    font-size: 13px;
  }

  .sidebar-retry {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .session-list {
    padding: 6px 8px;
  }

  .group-header {
    min-height: 44px;
    gap: 8px;
    padding: 8px 140px 8px 8px;
    font-size: 15px;
  }

  .group-count {
    min-width: 22px;
    height: 20px;
    padding: 0 6px;
    font-size: 12px;
    line-height: 20px;
  }

  /* На тач-экране кнопки папки видны всегда, без наведения; мишень 42x42.
     Worktree на телефоне создается из окна новой сессии: четыре кнопки в
     строке папки не помещаются. */
  .group-worktree {
    display: none;
  }

  .group-preset,
  .group-new,
  .group-open {
    padding: 13px;
    opacity: 1;
    pointer-events: auto;
    transform: translateY(-50%);
  }

  .group-open {
    right: 2px;
  }

  .group-new {
    right: 46px;
  }

  .group-preset {
    right: 90px;
  }

  .group-row.no-explorer .group-new {
    right: 2px;
  }

  .group-row.no-explorer .group-preset {
    right: 46px;
  }

  .group-row.no-explorer .group-header {
    padding-right: 94px;
  }

  .group-row:hover .group-header,
  .group-row:has(.group-preset:focus-visible) .group-header,
  .group-row:has(.group-new:focus-visible) .group-header,
  .group-row:has(.group-open:focus-visible) .group-header {
    padding-right: 140px;
  }

  .group-row.no-explorer:hover .group-header,
  .group-row.no-explorer:has(.group-preset:focus-visible) .group-header,
  .group-row.no-explorer:has(.group-new:focus-visible) .group-header {
    padding-right: 94px;
  }

  .group-preset svg,
  .group-new svg,
  .group-open svg {
    width: 16px;
    height: 16px;
  }

  .session-item {
    border-radius: 10px;
  }

  .session-open {
    min-height: 46px;
    justify-content: center;
    gap: 3px;
    padding: 8px 6px 8px 24px;
  }

  .session-title {
    font-size: 15px;
  }

  .session-meta {
    font-size: 12px;
  }

  .session-rename,
  .session-delete {
    opacity: 1;
    padding: 12px 9px;
  }

  .session-rename svg,
  .session-delete svg {
    width: 16px;
    height: 16px;
  }

  .session-rename-input {
    min-height: 42px;
    padding: 8px 10px;
    font-size: 16px;
  }

  .sidebar-empty {
    padding: 14px;
    font-size: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .refresh:not(:disabled):active,
  .sidebar-search:active,
  .sidebar-filter-toggle:active,
  .sidebar-settings:active,
  .sidebar-close:active,
  .sidebar-retry:active,
  .session-rename:active,
  .session-delete:active {
    transform: none;
  }

  .refresh.spinning svg {
    animation: none;
  }

  .group-fold-enter-active,
  .group-fold-leave-active {
    transition: none;
  }
}
</style>
