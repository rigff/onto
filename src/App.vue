<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";

import SessionView from "./components/chat/SessionView.vue";
import NewSessionPopover from "./components/shell/NewSessionPopover.vue";
import SessionSidebar from "./components/shell/SessionSidebar.vue";
import TabsBar from "./components/shell/TabsBar.vue";
import { useSidebarVisibility } from "./lib/composables/useSidebarVisibility";
import { useSidebarWidth } from "./lib/composables/useSidebarWidth";
import { useUiScale } from "./lib/composables/useUiScale";
import { prewarmAsr } from "./lib/modules/asr";
import { installBrowserShortcutGuard } from "./lib/modules/browser-shortcuts";
import { focusComposer } from "./lib/modules/ui-focus";
import {
  activateAdjacentTab,
  activeTab,
  cyclePermissionMode,
  initSessionManager,
  interrupt,
  newSessionDialogOpen,
} from "./lib/modules/session-manager";

const { width: sidebarWidth, startDrag } = useSidebarWidth();
const {
  sidebarVisible,
  compactViewport,
  toggle: toggleSidebar,
  closeDrawer,
  focusSessions,
} = useSidebarVisibility();
const { scale, indicatorVisible, init: initUiScale } = useUiScale();
let disposeBrowserGuard: (() => void) | null = null;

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
 * режим разрешений, Alt+Стрелки - соседние вкладки, Escape - стоп хода из
 * самой сессии (в сайдбаре и вкладках Esc ход не прерывает).
 */
function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyB") {
    event.preventDefault();
    toggleSidebar();
    return;
  }
  if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyE") {
    event.preventDefault();
    focusSessions();
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyI") {
    // В полях ввода (например, при переименовании) фокус не забираем.
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    focusComposer();
    return;
  }
  if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyM") {
    event.preventDefault();
    const tab = activeTab.value;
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
  // Не вырубаем ход случайным Esc из навигации по сессиям и вкладкам.
  if (isNavigationTarget(event.target)) return;
  const tab = activeTab.value;
  if (tab && tab.busy && tab.running) {
    void interrupt(tab.id);
  }
}

onMounted(() => {
  disposeBrowserGuard = installBrowserShortcutGuard();
  initUiScale();
  void initSessionManager();
  window.addEventListener("keydown", onGlobalKeydown);
  // Голосовая модель грузится в воркер заранее, пока окно простаивает.
  window.setTimeout(prewarmAsr, 1500);
});

onBeforeUnmount(() => {
  disposeBrowserGuard?.();
  disposeBrowserGuard = null;
  window.removeEventListener("keydown", onGlobalKeydown);
});
</script>

<template>
  <div class="app-layout">
    <TabsBar />
    <div class="app-body">
      <!-- В узком окне панель открывается поверх ленты (drawer). -->
      <div
        v-if="compactViewport && sidebarVisible"
        class="drawer-backdrop"
        @click="closeDrawer"
      />
      <SessionSidebar
        v-if="sidebarVisible"
        :class="{ drawer: compactViewport }"
        :style="{ width: `${sidebarWidth}px` }"
      />
      <div
        v-if="sidebarVisible && !compactViewport"
        class="sidebar-resizer"
        title="Потяните, чтобы изменить ширину панели"
        @pointerdown.prevent="startDrag"
      />
      <main class="session-area">
        <SessionView v-if="activeTab" :tab="activeTab" />
        <div v-else class="empty-state">
          <p class="empty-title">Нет открытых сессий</p>
          <p class="empty-hint">Создайте новую сессию кнопкой «+» или выберите последнюю слева.</p>
        </div>
      </main>
    </div>
    <NewSessionPopover v-if="newSessionDialogOpen" />
    <Transition name="fade">
      <div v-if="indicatorVisible" class="zoom-indicator">{{ Math.round(scale * 100) }}%</div>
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

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
