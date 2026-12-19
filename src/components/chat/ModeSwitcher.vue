<script setup lang="ts">
import { computed, ref } from "vue";

import {
  PERMISSION_MODES,
  permissionModeLabel,
  type PermissionMode,
} from "../../lib/modules/permission-modes";
import { setPermissionMode } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

const props = defineProps<{ tab: SessionTab }>();

const open = ref(false);
const current = computed(() => props.tab.permissionMode ?? "default");

async function choose(mode: PermissionMode): Promise<void> {
  open.value = false;
  await setPermissionMode(props.tab.id, mode);
}
</script>

<template>
  <div class="mode-switcher">
    <button
      class="mode-button"
      :class="`mode-${current}`"
      title="Режим разрешений: клик - выбрать, Ctrl+Shift+M - переключить"
      @click="open = !open"
    >
      <span class="mode-dot" />
      {{ permissionModeLabel(current) }}
      <Icon name="chevron" :size="12" :rotate="90" />
    </button>
    <div v-if="open" class="mode-backdrop" @click="open = false" />
    <div v-if="open" class="mode-menu">
      <button
        v-for="mode in PERMISSION_MODES"
        :key="mode.value"
        class="mode-item"
        :class="[`mode-${mode.value}`, { active: mode.value === current }]"
        @click="choose(mode.value)"
      >
        <span class="mode-dot" />
        <span class="mode-text">
          <span class="mode-name">{{ mode.label }}</span>
          <span class="mode-hint">{{ mode.hint }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.mode-switcher {
  position: relative;
}

/* Цветовая идентификация режимов: точка и подпись красятся в цвет режима. */
.mode-default {
  --mode-color: var(--text-dim);
}

.mode-acceptEdits {
  --mode-color: var(--green);
}

.mode-plan {
  --mode-color: var(--blue);
}

.mode-auto {
  --mode-color: var(--warning);
}

.mode-bypassPermissions {
  --mode-color: var(--danger);
}

.mode-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--mode-color);
}

.mode-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 6px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--mode-color);
  font-size: 12px;
  white-space: nowrap;
}

.mode-button:hover {
  background: var(--surface-high);
  border-color: var(--border);
}

.mode-backdrop {
  position: fixed;
  inset: 0;
  z-index: 30;
}

.mode-menu {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  width: 300px;
  padding: 6px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 31;
}

.mode-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  background: transparent;
  border: none;
  border-radius: 6px;
  text-align: left;
}

.mode-item:hover {
  background: var(--hover);
}

.mode-item.active {
  background: var(--accent-soft);
}

.mode-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.mode-name {
  color: var(--text);
  font-size: 13px;
}

.mode-item.active .mode-name {
  color: var(--mode-color);
}

.mode-hint {
  color: var(--text-faint);
  font-size: 11px;
}
</style>
