<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

import { useSidebarVisibility } from "../../lib/composables/useSidebarVisibility";
import {
  activateTab,
  activeTabId,
  closeTab,
  newSessionDialogOpen,
  tabs,
} from "../../lib/modules/session-manager";
import {
  openSettingsTab,
  settingsTabActive,
  settingsTabOpen,
} from "../../lib/modules/settings-tab";
import Icon from "../ui/Icon.vue";
import RemoteClientsBadge from "./RemoteClientsBadge.vue";
import SettingsTabItem from "./SettingsTabItem.vue";
import TabItem from "./TabItem.vue";

const { sidebarVisible, toggle: toggleSidebar, closeDrawer } = useSidebarVisibility();

/** Переход по вкладке закрывает шторку панели сессий на узком окне. */
function onActivateTab(id: string): void {
  activateTab(id);
  closeDrawer();
}

const tabsElement = ref<HTMLElement | null>(null);
// На телефоне вкладки листаются по горизонтали: активная всегда должна
// оказываться в видимой части полосы (например, после открытия настроек).
watch([activeTabId, settingsTabActive, settingsTabOpen], async () => {
  await nextTick();
  tabsElement.value
    ?.querySelector<HTMLElement>(".active")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
});
</script>

<template>
  <header class="tabs-bar">
    <button
      class="sidebar-toggle"
      :title="sidebarVisible ? 'Скрыть панель сессий (Ctrl+B)' : 'Показать панель сессий (Ctrl+B)'"
      @click="toggleSidebar"
    >
      <Icon name="panelLeft" :size="15" />
    </button>
    <div ref="tabsElement" class="tabs">
      <TabItem
        v-for="tab in tabs"
        :key="tab.id"
        :tab="tab"
        :active="tab.id === activeTabId && !settingsTabActive"
        @activate="onActivateTab(tab.id)"
        @close="closeTab(tab.id)"
      />
      <SettingsTabItem v-if="settingsTabOpen" />
    </div>
    <button
      class="new-tab"
      title="Новая сессия"
      @click="newSessionDialogOpen = !newSessionDialogOpen"
    >
      <Icon name="plus" :size="16" />
    </button>
    <button
      class="settings-toggle"
      :class="{ active: settingsTabActive }"
      title="Настройки (Ctrl+,)"
      @click="openSettingsTab"
    >
      <Icon name="settings" :size="15" />
    </button>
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

/* Индикатор подключений стоит справа от шестеренки, если он виден. */
.settings-toggle + :deep(.remote-clients) {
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

  /* Активная вкладка забирает свободную ширину, неактивные ужимаются. */
  .tabs :deep(.tab.active) {
    flex: 1 1 auto;
    max-width: none;
    min-width: 0;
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
