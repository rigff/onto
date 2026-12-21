<script setup lang="ts">
import {
  activateSettingsTab,
  closeSettingsTab,
  settingsTabActive,
} from "../../lib/modules/settings-tab";
import Icon from "../ui/Icon.vue";
</script>

<template>
  <div class="settings-tab" :class="{ active: settingsTabActive }" title="Настройки">
    <button class="settings-tab-main" @click="activateSettingsTab">
      <Icon name="settings" :size="13" />
      <span class="settings-tab-title">Настройки</span>
    </button>
    <button
      class="settings-tab-close"
      aria-label="Закрыть настройки"
      title="Закрыть настройки"
      @click.stop="closeSettingsTab"
    >
      <Icon name="x" :size="12" />
    </button>
  </div>
</template>

<style scoped>
.settings-tab {
  display: flex;
  align-items: center;
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  white-space: nowrap;
  max-width: 240px;
  flex-shrink: 0;
}

.settings-tab:hover {
  background: var(--hover-strong);
}

/* Фокус с клавиатуры: кольцо внутрь пилюли, как у вкладок сессий. */
.settings-tab:has(:focus-visible) {
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.settings-tab-main,
.settings-tab-close {
  background: transparent;
  border: none;
  color: inherit;
}

.settings-tab-main:focus-visible,
.settings-tab-close:focus-visible {
  outline: none;
}

.settings-tab-main {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px 6px 12px;
  min-width: 0;
}

.settings-tab.active {
  background: var(--tab-active-bg);
  color: var(--text);
  box-shadow: var(--tab-active-shadow);
}

.settings-tab.active:has(:focus-visible) {
  box-shadow: var(--tab-active-shadow), inset 0 0 0 1px var(--accent-border);
}

.settings-tab-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

.settings-tab-close {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--text-faint);
  border-radius: 8px;
  padding: 2px;
  margin-right: 4px;
}

.settings-tab-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

@media (max-width: 720px) {
  .settings-tab {
    min-height: 42px;
    font-size: 15px;
    border-radius: 13px;
  }

  .settings-tab-main {
    padding: 9px 4px 9px 12px;
    gap: 8px;
  }

  .settings-tab-main > svg {
    width: 16px;
    height: 16px;
  }

  .settings-tab-close {
    padding: 11px;
    margin: -8px -2px -8px 0;
    border-radius: 10px;
  }

  .settings-tab-close svg {
    width: 15px;
    height: 15px;
  }
}
</style>
