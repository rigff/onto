<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useRemoteClients } from "../../lib/composables/useRemoteClients";
import { describeUserAgent } from "../../lib/modules/client-info";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

// Индикатор удаленных подключений в полосе окна хоста: виден, только
// когда кто-то подключен по сети (в браузере компонент пуст).
const { clients } = useRemoteClients();
const open = ref(false);

// Открытый список клиентов - оверлей: Esc закрывает его, а не прерывает ход.
let disposeOverlay: (() => void) | null = null;
watch(open, (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (value) disposeOverlay = registerOverlay(() => { open.value = false; });
});
onBeforeUnmount(() => disposeOverlay?.());

const title = computed(() => `Удаленные подключения: ${clients.value.length}`);

/** Время подключения: сегодня - часы и минуты, иначе дата и время. */
function connectedAt(timestampMs: number): string {
  const date = new Date(timestampMs);
  const now = new Date();
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === now.toDateString() ? time : `${date.toLocaleDateString("ru-RU")} ${time}`;
}
</script>

<template>
  <div v-if="clients.length > 0" class="remote-clients">
    <button
      class="remote-badge"
      :class="{ active: open }"
      v-tooltip="title"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="title"
      @click="open = !open"
    >
      <span class="remote-dot" />
      <Icon name="smartphone" :size="14" />
      <span class="remote-count">{{ clients.length }}</span>
    </button>
    <Transition name="overlay-fade">
      <div v-if="open" class="remote-backdrop" @click="open = false" />
    </Transition>
    <Transition name="remote-pop">
      <div v-if="open" class="remote-menu" role="dialog" :aria-label="title">
        <p class="remote-title">Подключены по сети</p>
        <div v-for="client in clients" :key="client.clientId" class="remote-row">
          <Icon class="remote-row-icon" name="smartphone" :size="15" />
          <div class="remote-info">
            <span class="remote-name">{{ describeUserAgent(client.userAgent) }}</span>
            <span class="remote-meta">{{ client.ip }} · с {{ connectedAt(client.connectedAtMs) }}</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.remote-clients {
  position: relative;
  display: flex;
}

.remote-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.remote-badge:active {
  transform: scale(0.94);
}

.remote-badge:hover,
.remote-badge.active {
  background: var(--hover-strong);
  color: var(--text);
}

.remote-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 6px var(--green-soft);
}

.remote-count {
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.remote-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

.remote-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 280px;
  padding: 10px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
  z-index: 45;
}

.remote-title {
  margin: 0 0 6px;
  padding: 0 4px;
  font-size: 12px;
  color: var(--text-faint);
}

.remote-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 4px;
  border-radius: 8px;
}

.remote-row + .remote-row {
  border-top: 1px solid var(--border);
  border-radius: 0 0 8px 8px;
}

.remote-row-icon {
  color: var(--green);
}

.remote-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.remote-name {
  font-size: 13px;
  color: var(--text);
}

.remote-meta {
  font-size: 11px;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}

/* Список раскрывается из-под кнопки справа: тот же почерк, что у меню
   режима и модели. Уход короче входа. */
.remote-pop-enter-active {
  transition:
    opacity 0.16s ease,
    transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.remote-pop-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.14s ease-in;
}

.remote-pop-enter-from,
.remote-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
  transform-origin: top right;
}

@media (prefers-reduced-motion: reduce) {
  .remote-badge:active {
    transform: none;
  }

  .remote-pop-enter-from,
  .remote-pop-leave-to {
    transform: none;
  }
}
</style>
