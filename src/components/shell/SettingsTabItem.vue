<script setup lang="ts">
import {
  activateSettingsTab,
  closeSettingsTab,
  settingsTabActive,
} from "../../lib/modules/settings-tab";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

/** Средняя кнопка мыши по вкладке настроек закрывает ее, как вкладки сессий. */
function onAuxClick(event: MouseEvent): void {
  if (event.button !== 1) return;
  event.preventDefault();
  closeSettingsTab();
}
</script>

<template>
  <!-- Иконка-шестеренка остается у кнопки в полосе вкладок: здесь, в самой
       вкладке, она дублировала бы единственный вход в настройки. -->
  <div class="settings-tab" :class="{ active: settingsTabActive }" v-tooltip="'Настройки'" @auxclick="onAuxClick">
    <button
      class="settings-tab-main"
      :aria-current="settingsTabActive ? 'page' : undefined"
      @click="activateSettingsTab"
    >
      <span class="settings-tab-main-dot" />
      <span class="settings-tab-title">Настройки</span>
    </button>
    <button
      class="settings-tab-close"
      aria-label="Закрыть настройки"
      v-tooltip="'Закрыть настройки'"
      @click.stop="closeSettingsTab"
    >
      <Icon name="x" :size="12" />
    </button>
  </div>
</template>

<style scoped>
.settings-tab {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  white-space: nowrap;
  max-width: 240px;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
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

/* Точка в покое, как у вкладок сессий: строка настроек не выбивается из полосы. */
.settings-tab-main-dot {
  position: relative;
  top: 1px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-faint);
  flex-shrink: 0;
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
  /* Мишень 24x24, как у крестика вкладок сессий. */
  padding: 6px;
  margin: -2px 1px -2px -2px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.settings-tab-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.settings-tab-close:active {
  transform: scale(0.88);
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

  .settings-tab-main-dot {
    width: 9px;
    height: 9px;
  }

  .settings-tab-close {
    padding: 15px;
    margin: -12px -2px -12px 0;
    border-radius: 10px;
  }

  .settings-tab-close svg {
    width: 15px;
    height: 15px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-tab-close:active {
    transform: none;
  }
}
</style>
