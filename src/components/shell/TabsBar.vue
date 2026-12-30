<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { useSidebarVisibility } from "../../lib/composables/useSidebarVisibility";
import { isTauri } from "../../lib/api/transport";
import {
  activateTab,
  activeTabId,
  closeTab,
  newSessionDialogOpen,
  pinSessionTab,
  tabs,
} from "../../lib/modules/session-manager";
import {
  openSettingsTab,
  settingsTabActive,
  settingsTabOpen,
} from "../../lib/modules/settings-tab";
import Icon from "../ui/Icon.vue";
import AttentionInbox from "./AttentionInbox.vue";
import RemoteClientsBadge from "./RemoteClientsBadge.vue";
import SettingsTabItem from "./SettingsTabItem.vue";
import TabItem from "./TabItem.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const { sidebarVisible, toggle: toggleSidebar, closeDrawer } = useSidebarVisibility();

/** Переход по вкладке закрывает шторку панели сессий на узком окне. */
function onActivateTab(id: string): void {
  activateTab(id);
  closeDrawer();
}

const tabsElement = ref<HTMLElement | null>(null);
/** Активная вкладка всегда в видимой части полосы (телефон, много вкладок). */
function revealActiveTab(): void {
  tabsElement.value
    ?.querySelector<HTMLElement>(".active")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
// На телефоне вкладки листаются по горизонтали: активная всегда должна
// оказываться в видимой части полосы (например, после открытия настроек).
watch([activeTabId, settingsTabActive, settingsTabOpen], async () => {
  await nextTick();
  revealActiveTab();
});
/** Стрелки, Home и End в полосе вкладок переводят фокус и активируют вкладку.
 *  Закрытие и закрепление живут на своих кнопках и сюда не попадают. */
function onTabsKeydown(event: KeyboardEvent): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key;
  if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") return;
  const items = Array.from(
    tabsElement.value?.querySelectorAll<HTMLElement>(".tab-main, .settings-tab-main") ?? [],
  );
  if (items.length < 2) return;
  const index = items.findIndex((item) => item === document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  let next = index;
  if (key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
  else if (key === "ArrowRight") next = (index + 1) % items.length;
  else if (key === "Home") next = 0;
  else if (key === "End") next = items.length - 1;
  const target = items[next];
  target?.focus();
  target?.click();
}

/** Колесо мыши над полосой вкладок листает ее по горизонтали, когда вкладки
 *  не помещаются; горизонтальный трекпад и обычное колесо без переполнения
 *  не трогаем. */
function onTabsWheel(event: WheelEvent): void {
  const strip = tabsElement.value;
  if (!strip || strip.scrollWidth <= strip.clientWidth + 1) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  strip.scrollLeft += event.deltaY;
}

/** Двойной клик по пустому месту полосы открывает окно новой сессии, как в
 *  браузере; клики по вкладкам и кнопкам не перехватываются. */
function onTabsBarDblClick(event: MouseEvent): void {
  const target = event.target;
  if (target instanceof Element && target.closest("button, .tab, .settings-tab")) return;
  newSessionDialogOpen.value = true;
}

// Ширина окна или поворот телефона сужает полосу: активная вкладка могла
// оказаться за краем, возвращаем ее в кадр.
let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
  if (!tabsElement.value) return;
  resizeObserver = new ResizeObserver(revealActiveTab);
  resizeObserver.observe(tabsElement.value);
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <header class="tabs-bar" @dblclick="onTabsBarDblClick">
    <button
      class="sidebar-toggle"
      v-tooltip="sidebarVisible ? 'Скрыть панель сессий (Ctrl+B)' : 'Показать панель сессий (Ctrl+B)'"
      @click="toggleSidebar"
    >
      <Icon name="panelLeft" :size="15" />
    </button>
    <div ref="tabsElement" class="tabs" @keydown="onTabsKeydown" @wheel="onTabsWheel">
      <TabItem
        v-for="tab in tabs"
        :key="tab.id"
        :tab="tab"
        :active="tab.id === activeTabId && !settingsTabActive"
        @activate="onActivateTab(tab.id)"
        @close="closeTab(tab.id)"
        @pin="pinSessionTab(tab.id)"
      />
      <SettingsTabItem v-if="settingsTabOpen" />
    </div>
    <button
      class="new-tab"
      v-tooltip="isTauri() ? 'Новая сессия (Ctrl+N)' : 'Новая сессия'"
      :aria-keyshortcuts="isTauri() ? 'Control+N' : undefined"
      :aria-expanded="newSessionDialogOpen"
      aria-haspopup="dialog"
      @click="newSessionDialogOpen = !newSessionDialogOpen"
    >
      <Icon name="plus" :size="16" />
    </button>
    <button
      class="settings-toggle"
      :class="{ active: settingsTabActive }"
      v-tooltip="'Настройки (Ctrl+,)'"
      @click="openSettingsTab"
    >
      <Icon name="settings" :size="15" />
    </button>
    <AttentionInbox />
    <RemoteClientsBadge />
  </header>
</template>

<style scoped>
.tabs-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  background: var(--surface-high);
  border: 1px solid var(--glass-border);
  border-radius: 18px;
  box-shadow: var(--glass-shadow);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  user-select: none;
}

.sidebar-toggle {
  display: inline-flex;
  align-items: center;
  border: none;
  background: transparent;
  color: var(--text-dim);
  border-radius: 12px;
  padding: 6px 10px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.sidebar-toggle:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.sidebar-toggle:active {
  transform: scale(0.94);
}

.tabs {
  display: flex;
  overflow-x: auto;
  scrollbar-width: none;
  gap: 2px;
}

.new-tab {
  display: inline-flex;
  align-items: center;
  border: none;
  background: transparent;
  color: var(--text-dim);
  border-radius: 12px;
  padding: 6px 12px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.new-tab:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.new-tab:active {
  transform: scale(0.94);
}

.settings-toggle {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  border: none;
  background: transparent;
  color: var(--text-dim);
  border-radius: 12px;
  padding: 6px 10px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.settings-toggle:active {
  transform: scale(0.94);
}

/* Индикатор подключений стоит справа от шестеренки (или inbox внимания). */
.settings-toggle + :deep(.remote-clients),
.attention-wrap + :deep(.remote-clients) {
  margin-left: 4px;
}

.settings-toggle:hover,
.settings-toggle.active {
  background: var(--hover-strong);
  color: var(--text);
}

@media (max-width: 720px) {
  .tabs-bar {
    padding: 3px;
    gap: 2px;
    border-radius: 16px;
  }

  /* Настройки на телефоне открываются из шторки сессий: шестеренка в
     тесной полосе вкладок уступает место самим вкладкам. */
  .settings-toggle {
    display: none;
  }

  .tabs {
    flex: 1;
    min-width: 0;
    -webkit-overflow-scrolling: touch;
  }

  /* Активная вкладка не сжимается: ее заголовок и кнопки должны быть
     видны целиком, а полоса при нехватке места листается по горизонтали. */
  .tabs :deep(.tab.active) {
    flex: 1 0 auto;
    /* Не шире самой полосы: иначе крестик уезжал бы за видимую часть. */
    max-width: 100%;
    min-width: 0;
  }

  .tabs :deep(.tab.active .tab-title) {
    max-width: 120px;
  }

  .tabs :deep(.tab:not(.active)) {
    max-width: 88px;
  }

  /* Бейдж удаленных клиентов на телефоне - компактная круглая кнопка. */
  .tabs-bar :deep(.remote-badge) {
    justify-content: center;
    min-width: 42px;
    min-height: 42px;
    padding: 9px;
  }

  .tabs-bar :deep(.remote-count) {
    display: none;
  }

  .sidebar-toggle,
  .new-tab {
    justify-content: center;
    min-width: 42px;
    min-height: 42px;
    padding: 9px;
    border-radius: 13px;
    flex-shrink: 0;
  }

  .sidebar-toggle svg,
  .new-tab svg {
    width: 19px;
    height: 19px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sidebar-toggle:active,
  .new-tab:active,
  .settings-toggle:active {
    transform: none;
  }
}
</style>
