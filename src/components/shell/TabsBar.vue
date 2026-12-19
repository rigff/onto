<script setup lang="ts">
import { useSidebarVisibility } from "../../lib/composables/useSidebarVisibility";
import { useTheme } from "../../lib/composables/useTheme";
import {
  activateTab,
  activeTabId,
  closeTab,
  newSessionDialogOpen,
  tabs,
} from "../../lib/modules/session-manager";
import Icon from "../ui/Icon.vue";
import TabItem from "./TabItem.vue";

const { theme, toggle } = useTheme();
const { sidebarVisible, toggle: toggleSidebar } = useSidebarVisibility();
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
    <div class="tabs">
      <TabItem
        v-for="tab in tabs"
        :key="tab.id"
        :tab="tab"
        :active="tab.id === activeTabId"
        @activate="activateTab(tab.id)"
        @close="closeTab(tab.id)"
      />
    </div>
    <button
      class="new-tab"
      title="Новая сессия"
      @click="newSessionDialogOpen = !newSessionDialogOpen"
    >
      <Icon name="plus" :size="16" />
    </button>
    <button
      class="theme-toggle"
      :title="theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'"
      @click="toggle"
    >
      <Icon :name="theme === 'dark' ? 'sun' : 'moon'" :size="15" />
    </button>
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
}

.sidebar-toggle:hover {
  background: var(--hover-strong);
  color: var(--text);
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
}

.new-tab:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.theme-toggle {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  border: none;
  background: transparent;
  color: var(--text-dim);
  border-radius: 12px;
  padding: 6px 10px;
}

.theme-toggle:hover {
  background: var(--hover-strong);
  color: var(--text);
}
</style>
