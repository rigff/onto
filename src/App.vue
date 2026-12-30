<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";

import BypassConfirmDialog from "./components/chat/BypassConfirmDialog.vue";
import SessionView from "./components/chat/SessionView.vue";
import NewSessionPopover from "./components/shell/NewSessionPopover.vue";
import HistorySearchDialog from "./components/shell/HistorySearchDialog.vue";
import QuickSwitcher from "./components/shell/QuickSwitcher.vue";
import SessionSidebar from "./components/shell/SessionSidebar.vue";
import TabsBar from "./components/shell/TabsBar.vue";
import SettingsView from "./components/settings/SettingsView.vue";
import FolderPresetDialog from "./components/settings/FolderPresetDialog.vue";
import ProjectMemoryDialog from "./components/settings/ProjectMemoryDialog.vue";
import TooltipHost from "./components/ui/TooltipHost.vue";
import { closeFolderPresetDialog, folderPresetDialogCwd } from "./lib/modules/folder-presets";
import { useSidebarVisibility } from "./lib/composables/useSidebarVisibility";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, useSidebarWidth } from "./lib/composables/useSidebarWidth";
import { useDocumentTitle } from "./lib/composables/useDocumentTitle";
import { useUiScale } from "./lib/composables/useUiScale";
import { prewarmAsr } from "./lib/modules/asr";
import { eventSocketConnected, initEventSocket, isTauri } from "./lib/api/transport";
import { installBrowserShortcutGuard } from "./lib/modules/browser-shortcuts";
import { installExternalLinkGuard } from "./lib/modules/external-links";
import { closeSettingsTab, openSettingsTab, settingsTabActive, settingsTabOpen } from "./lib/modules/settings-tab";
import { closeTopOverlay, hasOpenOverlay } from "./lib/modules/overlay-stack";
import {
  closeQuickSwitcher,
  openCommandPalette,
  openQuickSwitcher,
  quickSwitcherOpen,
} from "./lib/modules/quick-switcher";
import { focusSearchInput, navigateSearch, searchOpen, toggleSearch } from "./lib/modules/session-search";
import { historySearchOpen, openHistorySearch } from "./lib/modules/history-search";
import { focusComposer } from "./lib/modules/ui-focus";
import { startPushNotifications, stopPushNotifications } from "./lib/modules/push-notifier";
import {
  activateAdjacentTab,
  activeTab,
  closeTab,
  cyclePermissionMode,
  initSessionManager,
  interrupt,
  newSessionDialogOpen,
  openSession,
  recentSessions,
  refreshRecentSessions,
  refreshRecentSessionsOnFocus,
  reopenClosedTab,
} from "./lib/modules/session-manager";
import { vTooltip } from "./lib/modules/tooltip-directive";

const {
  width: sidebarWidth,
  startDrag,
  resetWidth: resetSidebarWidth,
  resizeBy: resizeSidebar,
} = useSidebarWidth();
const {
  sidebarVisible,
  compactViewport,
  toggle: toggleSidebar,
  closeDrawer,
  focusSessions,
} = useSidebarVisibility();
const { scale, indicatorVisible, init: initUiScale } = useUiScale();
useDocumentTitle();
/** В браузере связь с веб-сервером может пропасть: показываем баннер. */
const connectionLost = computed(() => !isTauri() && !eventSocketConnected.value);
let disposeBrowserGuard: (() => void) | null = null;
let disposeLinkGuard: (() => void) | null = null;

/** Поле ввода: там Alt+Стрелки не переключают вкладки, а редактируют текст. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/** Фокус в навигации (панель сессий, полоса вкладок), а не в самой сессии. */
function isNavigationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(".sidebar, .tabs-bar"));
}

/**
 * Глобальные сочетания как в VS Code: Ctrl+B - панель сессий, Ctrl+Shift+E -
 * фокус на нее (Explorer), Ctrl+I - фокус на поле ввода, Ctrl+Shift+M -
 * режим разрешений, Ctrl+, - настройки, Alt+Стрелки - соседние вкладки,
 * Escape - стоп хода из самой сессии (в сайдбаре и вкладках Esc ход не
 * прерывает).
 */
function onGlobalKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "Comma") {
    event.preventDefault();
    openSettingsTab();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === "KeyF") {
    // Поиск по всей истории сессий, включая закрытые: Ctrl+Shift+F.
    event.preventDefault();
    if (historySearchOpen.value) return;
    // Модальные диалоги с фокус-трапом не перекрываем, а поле поиска по
    // ленте и поповеры открытый поиск по истории просто сменяет.
    if (document.querySelector("[aria-modal='true']")) return;
    openHistorySearch();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "KeyF") {
    // Поиск по сессии вместо браузерного поиска по странице: в окне его
    // глушит browser-shortcuts, в браузере подавляем сами.
    event.preventDefault();
    if (settingsTabActive.value || !activeTab.value) return;
    if (searchOpen.value) {
      focusSearchInput();
      return;
    }
    if (hasOpenOverlay()) return;
    // В полях ввода (переименование, фильтр, каталог) свой поиск не нужен;
    // из поля сообщения Ctrl+F работает как обычно.
    const target = event.target;
    if (isEditableTarget(target) && !(target instanceof HTMLTextAreaElement)) return;
    toggleSearch();
    return;
  }
  if (searchOpen.value && !event.ctrlKey && !event.metaKey && !event.altKey && event.code === "F3") {
    // F3 / Shift+F3 листают совпадения открытого поиска, даже если фокус
    // ушел из поля поиска в ленту или композер.
    event.preventDefault();
    navigateSearch(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyB") {
    event.preventDefault();
    toggleSidebar();
    return;
  }
  if (isTauri() && event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyW") {
    // Закрытие активной вкладки как в браузере; в веб-версии Ctrl+W
    // остается браузеру, чтобы не ломать закрытие самой вкладки браузера.
    event.preventDefault();
    if (settingsTabActive.value) {
      closeSettingsTab();
      return;
    }
    const tab = activeTab.value;
    if (tab) void closeTab(tab.id);
    return;
  }
  if (isTauri() && event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyN") {
    // Новая вкладка-сессия как в браузере; в веб-версии Ctrl+N остается браузеру.
    event.preventDefault();
    newSessionDialogOpen.value = true;
    return;
  }
  if (isTauri() && event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyT") {
    // Вернуть закрытую вкладку как в браузере; в веб-версии сочетание остается браузеру.
    event.preventDefault();
    void reopenClosedTab();
    return;
  }
  if (isTauri() && event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyR") {
    // С активной вкладкой Ctrl+R обрабатывает SessionView (история сессии);
    // без вкладки глушим хотя бы браузерное обновление страницы.
    if (!activeTab.value) {
      event.preventDefault();
      if (settingsTabActive.value) void refreshRecentSessions();
    }
    return;
  }
  if (isTauri() && event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyP") {
    // Ctrl+P в окне - быстрый переход к сессии вместо печати страницы.
    event.preventDefault();
    if (quickSwitcherOpen.value) {
      closeQuickSwitcher();
      return;
    }
    if (hasOpenOverlay() || document.querySelector("[aria-modal='true']")) return;
    // В полях ввода (переименование, фильтр) не перехватываем; из поля
    // сообщения переход работает как обычно.
    const target = event.target;
    if (isEditableTarget(target) && !(target instanceof HTMLTextAreaElement)) return;
    openQuickSwitcher("sessions");
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyK") {
    // Ctrl+K - палитра команд (сессии - отдельным окном по Ctrl+P); в веб-версии
    // перехватываем так же, как Ctrl+F, чтобы окно не уходило в поиск браузера.
    event.preventDefault();
    if (quickSwitcherOpen.value) {
      closeQuickSwitcher();
      return;
    }
    if (hasOpenOverlay() || document.querySelector("[aria-modal='true']")) return;
    const target = event.target;
    if (isEditableTarget(target) && !(target instanceof HTMLTextAreaElement)) return;
    openCommandPalette();
    return;
  }
  if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyE") {
    event.preventDefault();
    focusSessions();
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyI") {
    // В полях ввода (например, при переименовании) фокус не забираем; в
    // настройках поля ввода сессии скрыты, туда фокус тоже не увести.
    if (isEditableTarget(event.target) || settingsTabActive.value) return;
    event.preventDefault();
    focusComposer();
    return;
  }
  if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyM") {
    event.preventDefault();
    const tab = settingsTabActive.value ? null : activeTab.value;
    if (tab) void cyclePermissionMode(tab.id);
    return;
  }
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.metaKey &&
    (event.code === "ArrowLeft" || event.code === "ArrowRight")
  ) {
    // Работает и из поля ввода: вкладки переключаются, не выходя из композера.
    event.preventDefault();
    activateAdjacentTab(event.code === "ArrowRight" ? 1 : -1);
    return;
  }
  if (event.key !== "Escape" || event.defaultPrevented) return;
  // Открытый оверлей (меню, поповер, диалог) забирает Esc: он закрывает
  // верхний слой и не доходит до прерывания хода.
  if (closeTopOverlay()) {
    event.preventDefault();
    return;
  }
  // Шторка панели сессий в узком окне: Esc закрывает ее, а не прерывает ход.
  if (compactViewport.value && sidebarVisible.value) {
    event.preventDefault();
    closeDrawer();
    return;
  }
  // Не вырубаем ход случайным Esc из навигации по сессиям, вкладкам и настройкам.
  if (isNavigationTarget(event.target) || settingsTabActive.value) return;
  const tab = activeTab.value;
  if (tab && tab.busy && tab.running) {
    void interrupt(tab.id);
  }
}

/** Клавиши на разделителе сайдбара: стрелки меняют ширину, Home возвращает стандартную. */
function onResizerKeydown(event: KeyboardEvent): void {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    resizeSidebar(-16);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    resizeSidebar(16);
  } else if (event.key === "Home") {
    event.preventDefault();
    resetSidebarWidth();
  }
}

/** Из пустого состояния: последняя сессия открывается одним нажатием. */
function openLastSession(): void {
  const meta = recentSessions.value[0];
  if (!meta) return;
  void openSession(meta).then(() => focusComposer());
}

/** Возврат в окно или вкладку браузера: список сессий мог пополниться из терминала. */
function onWindowFocus(): void {
  refreshRecentSessionsOnFocus();
}

function onVisibilityChange(): void {
  if (document.visibilityState === "visible") refreshRecentSessionsOnFocus();
}

onMounted(() => {
  // Защита от браузерных сочетаний и контекстного меню нужна только WebView:
  // в обычном браузере Ctrl+R и прочие ведут себя как привычно пользователю.
  if (isTauri()) disposeBrowserGuard = installBrowserShortcutGuard();
  disposeLinkGuard = installExternalLinkGuard();
  initUiScale();
  // В браузере поднимаем WebSocket событий: в окне Tauri он не нужен.
  initEventSocket();
  void initSessionManager();
  // Пуши на телефон шлет только ведущее окно, а не веб-клиенты.
  startPushNotifications();
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("focus", onWindowFocus);
  document.addEventListener("visibilitychange", onVisibilityChange);
  // Голосовая модель грузится в воркер заранее, пока окно простаивает.
  window.setTimeout(prewarmAsr, 1500);
});

onBeforeUnmount(() => {
  disposeBrowserGuard?.();
  disposeBrowserGuard = null;
  disposeLinkGuard?.();
  disposeLinkGuard = null;
  stopPushNotifications();
  window.removeEventListener("keydown", onGlobalKeydown);
  window.removeEventListener("focus", onWindowFocus);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});
</script>

<template>
  <div class="app-layout">
    <TabsBar />
    <div class="app-body">
      <!-- В узком окне панель открывается поверх ленты (drawer) и выезжает слева;
           на широком окне панель появляется сразу, без анимации. -->
      <Transition name="overlay-fade">
        <div
          v-if="compactViewport && sidebarVisible"
          class="drawer-backdrop"
          @click="closeDrawer"
        />
      </Transition>
      <Transition name="drawer-slide" :css="compactViewport">
        <SessionSidebar
          v-if="sidebarVisible"
          :class="{ drawer: compactViewport }"
          :style="{ width: `${sidebarWidth}px` }"
        />
      </Transition>
      <div
        v-if="sidebarVisible && !compactViewport"
        class="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Ширина панели сессий"
        :aria-valuenow="sidebarWidth"
        :aria-valuemin="SIDEBAR_MIN_WIDTH"
        :aria-valuemax="SIDEBAR_MAX_WIDTH"
        tabindex="0"
        v-tooltip="'Потяните или стрелками измените ширину панели; двойной клик - стандартная'"
        @pointerdown.prevent="startDrag"
        @dblclick="resetSidebarWidth"
        @keydown="onResizerKeydown"
      />
      <main class="session-area">
        <!-- Сессия остается смонтированной, пока открыты настройки: черновик
             в поле ввода и запись голоса не теряются при переходе. -->
        <SettingsView v-if="settingsTabOpen" v-show="settingsTabActive" />
        <SessionView v-if="activeTab" v-show="!settingsTabActive" :tab="activeTab" />
        <div v-if="!activeTab && !settingsTabActive" class="empty-state">
          <p class="empty-title">Нет открытых сессий</p>
          <p class="empty-hint">Создайте новую сессию кнопкой «+»{{ recentSessions.length > 0 ? " или выберите последнюю слева" : "" }}{{ recentSessions.length > 0 ? ", а Ctrl+P откроет переход к сессии" : "" }}.</p>
          <div class="empty-actions">
            <button class="empty-new" @click="newSessionDialogOpen = true">Новая сессия</button>
            <button v-if="recentSessions.length > 0" class="empty-open" @click="openLastSession">
              Открыть последнюю
            </button>
          </div>
        </div>
      </main>
    </div>
    <Transition name="overlay-dialog">
      <NewSessionPopover v-if="newSessionDialogOpen" />
    </Transition>
    <FolderPresetDialog v-if="folderPresetDialogCwd" @close="closeFolderPresetDialog" />
    <QuickSwitcher />
    <HistorySearchDialog />
    <ProjectMemoryDialog />
    <BypassConfirmDialog />
    <TooltipHost />
    <Transition name="fade">
      <div v-if="indicatorVisible" class="zoom-indicator">{{ Math.round(scale * 100) }}%</div>
    </Transition>
    <Transition name="fade">
      <div v-if="connectionLost" class="connection-banner">
        Соединение с сервером потеряно, переподключение...
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.app-layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  /* Панели - плавающие капсулы над обоями: отступы и зазоры между ними. */
  padding: 10px;
  gap: 10px;
}

.app-body {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  gap: 10px;
}

.drawer-backdrop {
  position: absolute;
  inset: 0;
  z-index: 19;
  border-radius: 20px;
  background: var(--backdrop);
}

.drawer {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 20;
}

.sidebar-resizer {
  width: 6px;
  flex-shrink: 0;
  margin: 0 -8px;
  cursor: col-resize;
  position: relative;
  z-index: 5;
  border-radius: 3px;
}

.sidebar-resizer:hover {
  background: var(--hover-strong);
}

.sidebar-resizer:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 0;
  background: var(--accent-soft);
}

.session-area {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
  border-radius: 22px;
  border: 1px solid var(--glass-border);
  background: var(--glass-bg);
  box-shadow: var(--glass-shadow);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
  color: var(--text-dim);
}

.empty-title {
  font-size: 16px;
  margin: 0;
  color: var(--text);
}

.empty-hint {
  margin: 0;
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 10px;
}

.empty-new,
.empty-open {
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.empty-new {
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--accent);
}

.empty-new:hover {
  background: var(--accent-fill);
  color: var(--on-accent);
}

.empty-open {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-dim);
}

.empty-open:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.empty-new:active,
.empty-open:active {
  transform: scale(0.97);
}

.zoom-indicator {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 12px;
  background: var(--surface-high);
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  color: var(--text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  backdrop-filter: var(--glass-blur);
  box-shadow: var(--shadow);
  pointer-events: none;
  z-index: 200;
}

.connection-banner {
  position: fixed;
  top: calc(12px + env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(var(--viewport-w, 100vw) - 24px);
  padding: 6px 14px;
  background: var(--glass-panel);
  border: 1px solid var(--danger);
  border-radius: 999px;
  color: var(--danger);
  font-size: 13px;
  text-align: center;
  box-shadow: var(--shadow);
  pointer-events: none;
  z-index: 205;
}

@media (max-width: 720px) {
  /* Вырезы и скругления экрана: отступы уходят за безопасную зону. */
  .app-layout {
    padding:
      calc(6px + env(safe-area-inset-top))
      calc(6px + env(safe-area-inset-right))
      calc(6px + env(safe-area-inset-bottom))
      calc(6px + env(safe-area-inset-left));
    gap: 6px;
  }

  .app-body {
    gap: 6px;
  }

  .session-area,
  .drawer-backdrop {
    border-radius: 16px;
  }

  /* Шторка панели сессий на телефоне: шире, чем окно настройки на ПК. */
  .drawer:deep(.sidebar),
  .drawer {
    width: min(calc(var(--viewport-w, 100vw) * 86 / 100), 340px) !important;
  }

  .connection-banner {
    font-size: 14px;
    padding: 8px 16px;
  }

  .empty-new,
  .empty-open {
    min-height: 42px;
    padding: 10px 16px;
    font-size: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .empty-new:active,
  .empty-open:active {
    transform: none;
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Шторка панели сессий на узком окне выезжает слева и уходит короче. */
.drawer-slide-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

.drawer-slide-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.16s ease-in;
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  opacity: 0;
  transform: translateX(-100%);
}

@media (prefers-reduced-motion: reduce) {
  .drawer-slide-enter-active {
    transition: opacity 0.14s ease;
  }

  .drawer-slide-leave-active {
    transition: opacity 0.1s ease;
  }

  .drawer-slide-enter-from,
  .drawer-slide-leave-to {
    transform: none;
  }
}
</style>
