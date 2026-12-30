<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useMenuNavigation } from "../../lib/composables/useMenuNavigation";
import {
  autonomyOf,
  formatAutonomyRemaining,
  openAutopilotDialog,
} from "../../lib/modules/autonomy";
import { autonomyThresholdFor } from "../../lib/modules/autonomy-settings";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import {
  PERMISSION_MODES,
  permissionModeLabel,
  type PermissionMode,
} from "../../lib/modules/permission-modes";
import { setPermissionMode } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

const open = ref(false);
/** Момент открытия меню: остаток времени в подписи считается от него, а не
 *  от застывшего значения в reactive-состоянии. */
const openedAt = ref(Date.now());
const triggerElement = ref<HTMLElement | null>(null);
const menuElement = ref<HTMLElement | null>(null);
const { onMenuKeydown } = useMenuNavigation({
  open,
  menu: menuElement,
  trigger: triggerElement,
  itemSelector: ".mode-item",
  activeSelector: ".mode-item.active",
});
const current = computed(() => props.tab.permissionMode ?? "default");

/** Автопилот - не режим Claude, а отдельный пункт меню под режимами. Пока
 *  автопилот активен, переключатель режимов скрыт: в статус-баре за него
 *  отвечает один чип автопилота со своим поповером. */
const autopilotState = computed(() => autonomyOf(props.tab.id));
const autopilotHint = computed(() => {
  const state = autopilotState.value;
  if (!state) {
    // Порог у сессии может быть переопределен в диалоге запуска: показываем
    // тот, что реально сработает при старте.
    return `сам продолжит работу до дедлайна, сжатие при ${autonomyThresholdFor(props.tab.id)}%`;
  }
  if (state.status === "active") {
    return `идет · осталось ${formatAutonomyRemaining(state.endAt - openedAt.value)}`;
  }
  if (state.status === "paused") return "на паузе";
  return "завершен";
});

function chooseAutopilot(): void {
  open.value = false;
  openAutopilotDialog(props.tab.id);
}

// Открытое меню - верхний оверлей: Esc закрывает его, а не прерывает ход.
let disposeOverlay: (() => void) | null = null;
watch(open, (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (value) {
    openedAt.value = Date.now();
    disposeOverlay = registerOverlay(() => { open.value = false; });
  }
});
onBeforeUnmount(() => disposeOverlay?.());

async function choose(mode: PermissionMode): Promise<void> {
  open.value = false;
  await setPermissionMode(props.tab.id, mode);
}
</script>

<template>
  <div class="mode-switcher">
    <button
      ref="triggerElement"
      class="mode-button"
      :class="`mode-${current}`"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="`Режим разрешений: ${permissionModeLabel(current)}`"
      v-tooltip="`Режим разрешений: ${permissionModeLabel(current)} · клик - выбрать, Ctrl+Shift+M - переключить`"
      @click="open = !open"
    >
      <span class="mode-dot" />
      <span class="mode-label">{{ permissionModeLabel(current) }}</span>
      <Icon name="chevron" :size="12" :rotate="open ? 270 : 90" />
    </button>
    <div v-if="open" class="mode-backdrop" @click="open = false" />
    <Transition name="mode-pop">
      <div
        v-if="open"
        ref="menuElement"
        class="mode-menu"
        role="menu"
        aria-label="Режим разрешений"
        @keydown="onMenuKeydown"
      >
        <button
          v-for="mode in PERMISSION_MODES"
          :key="mode.value"
          class="mode-item"
          role="menuitemradio"
          :aria-checked="mode.value === current"
          :class="[`mode-${mode.value}`, { active: mode.value === current }]"
          @click="choose(mode.value)"
        >
          <span class="mode-dot" />
          <span class="mode-text">
            <span class="mode-name">{{ mode.label }}</span>
            <span class="mode-hint">{{ mode.hint }}</span>
          </span>
        </button>
        <div class="mode-divider" aria-hidden="true" />
        <button
          class="mode-item mode-autopilot"
          :class="{ active: autopilotState?.status === 'active' }"
          role="menuitem"
          @click="chooseAutopilot"
        >
          <span class="mode-dot" />
          <span class="mode-text">
            <span class="mode-name">Автопилот</span>
            <span class="mode-hint">{{ autopilotHint }}</span>
          </span>
        </button>
      </div>
    </Transition>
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

.mode-autopilot {
  --mode-color: var(--accent);
}

.mode-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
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
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.mode-button:hover {
  background: var(--surface-high);
  border-color: var(--border);
}

.mode-button:active {
  transform: scale(0.96);
}

.mode-backdrop {
  position: fixed;
  inset: 0;
  z-index: 30;
}

.mode-menu {
  position: absolute;
  /* Кнопка режима живет у правого края статус-бара: меню раскрываем
     влево от нее, иначе правый край обрезается overflow области сессии. */
  bottom: calc(100% + 6px);
  right: 0;
  width: min(300px, calc(var(--viewport-w, 100vw) - 32px));
  padding: 6px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 31;
  transform-origin: bottom right;
}

.mode-pop-enter-active,
.mode-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.mode-pop-enter-from,
.mode-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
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
  transition: background-color 0.12s ease;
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

@media (max-width: 720px) {
  .mode-button {
    min-height: 42px;
    padding: 7px 8px;
    gap: 6px;
    border-radius: 8px;
    font-size: 13px;
  }

  /* В тесном статус-баре режим сворачивается до точки и шеврона:
     полное имя видно в открытом меню. */
  .mode-label {
    display: none;
  }

  .mode-dot {
    width: 8px;
    height: 8px;
  }

  /* На телефоне кнопка режима стоит не у правого края, поэтому меню
     растягиваем по ширине области сессии над статус-баром. */
  .mode-menu {
    position: fixed;
    left: 12px;
    right: 12px;
    bottom: 54px;
    width: auto;
    padding: 6px;
  }

  .mode-item {
    padding: 11px 10px;
    border-radius: 10px;
  }

  .mode-name {
    font-size: 15px;
  }

  .mode-hint {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mode-button:active {
    transform: none;
  }

  .mode-pop-enter-from,
  .mode-pop-leave-to {
    transform: none;
  }
}
</style>
