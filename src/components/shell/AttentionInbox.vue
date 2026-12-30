<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { autonomyStates } from "../../lib/modules/autonomy";
import { collectAttentionItems, type AttentionItem } from "../../lib/modules/attention-inbox";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { activateTab, tabs } from "../../lib/modules/session-manager";
import { formatClock } from "../../lib/modules/timestamps";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Inbox внимания: точка входа в полосе вкладок со счетчиком того, что
 *  требует человека. Клик по записи открывает нужную сессию. */
const items = computed(() => collectAttentionItems(tabs, autonomyStates));
const open = ref(false);
const buttonElement = ref<HTMLElement | null>(null);
const panelElement = ref<HTMLElement | null>(null);

const toggleLabel = computed(() =>
  items.value.length > 0
    ? `Требует внимания: ${items.value.length} · клик - показать список`
    : "Требует внимания",
);

let disposeOverlay: (() => void) | null = null;
watch(open, async (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (value) {
    disposeOverlay = registerOverlay(() => {
      open.value = false;
    });
    await nextTick();
    panelElement.value?.querySelector<HTMLElement>(".attention-item")?.focus();
  } else if (buttonElement.value?.isConnected) {
    buttonElement.value.focus();
  }
});
// Записи исчезли, пока панель открыта (ответили с телефона): закрываем ее,
// иначе оверлей останется зарегистрированным и съест следующий Esc.
watch(
  () => items.value.length,
  (count) => {
    if (count === 0) open.value = false;
  },
);
onBeforeUnmount(() => disposeOverlay?.());

function jump(item: AttentionItem): void {
  open.value = false;
  activateTab(item.sessionId);
}
</script>

<template>
  <div v-if="items.length > 0" class="attention-wrap">
    <button
      ref="buttonElement"
      class="attention-toggle"
      :class="{ active: open }"
      type="button"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="toggleLabel"
      v-tooltip="toggleLabel"
      @click="open = !open"
    >
      <Icon name="bell" :size="15" />
      <span class="attention-count" aria-hidden="true">{{ items.length > 99 ? "99+" : items.length }}</span>
    </button>
    <div v-if="open" class="attention-backdrop" @click="open = false" />
    <Transition name="attention-pop">
      <div
        v-if="open"
        ref="panelElement"
        class="attention-panel"
        role="dialog"
        aria-label="Требует внимания"
      >
        <div class="attention-head">
          <span class="attention-title">Требует внимания</span>
          <span class="attention-sub">клик по записи откроет сессию</span>
        </div>
        <p v-if="items.length === 0" class="attention-empty">
          Все свободно: сессии и автопилот идут сами.
        </p>
        <ul v-else class="attention-list">
          <li v-for="item in items" :key="item.id">
            <button
              class="attention-item"
              :class="`kind-${item.kind}`"
              type="button"
              @click="jump(item)"
            >
              <span class="attention-dot" aria-hidden="true" />
              <span class="attention-text">
                <span class="attention-item-head">
                  <span class="attention-session" v-tooltip="item.sessionTitle">
                    {{ item.sessionTitle }}
                  </span>
                  <span v-if="item.timestampMs" class="attention-time">
                    {{ formatClock(item.timestampMs) }}
                  </span>
                </span>
                <span class="attention-reason">{{ item.reason }}</span>
                <span class="attention-detail" v-tooltip="item.detail">{{ item.detail }}</span>
              </span>
            </button>
          </li>
        </ul>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.attention-wrap {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}

.attention-toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 10px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--warning);
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.attention-toggle:hover,
.attention-toggle.active {
  background: var(--hover-strong);
}

.attention-toggle:active {
  transform: scale(0.94);
}

.attention-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--warning);
  color: var(--bg);
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
}

.attention-backdrop {
  position: fixed;
  inset: 0;
  z-index: 44;
}

.attention-panel {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 45;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: min(340px, calc(var(--viewport-w, 100vw) - 24px));
  max-height: min(calc(var(--viewport-h, 100vh) * 60 / 100), 420px);
  padding: 10px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  transform-origin: top right;
}

.attention-pop-enter-active,
.attention-pop-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.16s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.attention-pop-enter-from,
.attention-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

.attention-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.attention-title {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.attention-sub {
  color: var(--text-faint);
  font-size: 12px;
}

.attention-empty {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.attention-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.attention-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  transition: background-color 0.12s ease;
}

.attention-item:hover,
.attention-item:focus-visible {
  background: var(--hover);
}

.attention-item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.attention-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  margin-top: 5px;
  border-radius: 50%;
  background: var(--warning);
}

.attention-item.kind-autopilot-finished .attention-dot {
  background: var(--accent);
}

.attention-item.kind-background-failed .attention-dot {
  background: var(--danger);
}

.attention-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.attention-item-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.attention-session {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.attention-time {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.attention-reason {
  color: var(--text-dim);
  font-size: 12px;
}

.attention-detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-size: 11px;
}

@media (max-width: 720px) {
  .attention-wrap {
    margin-left: auto;
  }

  .attention-toggle {
    min-width: 42px;
    min-height: 42px;
    padding: 9px;
    border-radius: 13px;
  }

  .attention-toggle svg {
    width: 19px;
    height: 19px;
  }

  .attention-panel {
    position: fixed;
    top: calc(56px + env(safe-area-inset-top));
    left: 8px;
    right: 8px;
    width: auto;
    max-height: min(calc(var(--viewport-h, 100vh) * 70 / 100), 460px);
  }

  .attention-item {
    min-height: 42px;
    padding: 8px;
  }

  .attention-session {
    font-size: 14px;
  }

  .attention-reason {
    font-size: 13px;
  }

  .attention-detail,
  .attention-time {
    font-size: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .attention-toggle:active {
    transform: none;
  }

  .attention-pop-enter-from,
  .attention-pop-leave-to {
    transform: none;
  }
}
</style>
