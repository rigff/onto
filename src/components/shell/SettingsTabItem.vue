<script setup lang="ts">
import {
  activateSettingsTab,
  closeSettingsTab,
  settingsTabActive,
} from "../../lib/modules/settings-tab";
import Icon from "../ui/Icon.vue";
</script>

<template>
  <button
    class="settings-tab"
    :class="{ active: settingsTabActive }"
    title="Настройки"
    @click="activateSettingsTab"
  >
    <Icon name="settings" :size="13" />
    <span class="settings-tab-title">Настройки</span>
    <span class="settings-tab-close" title="Закрыть настройки" @click.stop="closeSettingsTab">
      <Icon name="x" :size="12" />
    </span>
  </button>
</template>

<style scoped>
.settings-tab {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  white-space: nowrap;
  max-width: 240px;
}

.settings-tab:hover {
  background: var(--hover-strong);
}

/* Фокус с клавиатуры: кольцо внутрь пилюли, как у вкладок сессий. */
.settings-tab:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.settings-tab.active {
  background: var(--tab-active-bg);
  color: var(--text);
  box-shadow: var(--tab-active-shadow);
}

.settings-tab-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

.settings-tab-close {
  display: inline-flex;
  align-items: center;
  color: var(--text-faint);
  border-radius: 8px;
  padding: 2px;
}

.settings-tab-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}
</style>
