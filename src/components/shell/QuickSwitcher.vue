<script setup lang="ts">
import { ref } from "vue";

import { useQuickSwitcher } from "../../lib/composables/useQuickSwitcher";
import { closeQuickSwitcher, quickSwitcherOpen } from "../../lib/modules/quick-switcher";
import Icon from "../ui/Icon.vue";

const dialogElement = ref<HTMLElement | null>(null);
const inputElement = ref<HTMLInputElement | null>(null);
const listElement = ref<HTMLElement | null>(null);
const { query, activeIndex, entries, onInputKeydown, select } = useQuickSwitcher({
  dialog: dialogElement,
  input: inputElement,
  list: listElement,
});
</script>

<template>
  <Transition name="overlay-dialog">
    <div v-if="quickSwitcherOpen" class="switcher-backdrop" @click.self="closeQuickSwitcher">
      <div ref="dialogElement" class="switcher" role="dialog" aria-modal="true" aria-label="Перейти к сессии">
        <input
          ref="inputElement"
          v-model="query"
          class="switcher-input"
          placeholder="Перейти к сессии: имя или папка"
          aria-label="Поиск сессии"
          spellcheck="false"
          @keydown="onInputKeydown"
        />
        <div ref="listElement" class="switcher-list">
          <button
            v-for="(entry, index) in entries"
            :key="entry.id"
            class="switcher-item"
            :class="{ active: index === activeIndex }"
            @mouseenter="activeIndex = index"
            @click="select(index)"
          >
            <span class="switcher-title-line">
              <span
                v-if="entry.status && entry.status !== 'idle'"
                class="switcher-dot"
                :class="entry.status"
                aria-hidden="true"
              />
              <span class="switcher-title">{{ entry.title }}</span>
              <span
                v-if="entry.draft"
                class="switcher-draft"
                role="img"
                aria-label="Есть неотправленный черновик"
                title="Есть неотправленный черновик"
              >
                <Icon name="pencil" :size="11" />
              </span>
            </span>
            <span class="switcher-meta">
              <span v-if="entry.open" class="switcher-badge">{{ entry.active ? "сейчас" : "открыта" }}</span>
              <span v-if="entry.statusLabel" class="switcher-status">{{ entry.statusLabel }}</span>
              <span v-if="entry.timeLabel" class="switcher-time">{{ entry.timeLabel }}</span>
              <span class="switcher-cwd">{{ entry.cwd }}</span>
            </span>
          </button>
          <p v-if="entries.length === 0" class="switcher-empty">Ничего не найдено</p>
        </div>
        <p class="switcher-foot">Стрелки - выбрать, Enter - открыть, Esc - закрыть</p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.switcher-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: var(--backdrop);
}

.switcher {
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  /* Проценты от слоя, а не vh: при масштабе интерфейса окно остается в экране. */
  max-height: min(460px, 82%);
  overflow: hidden;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
}

.switcher-input {
  flex-shrink: 0;
  width: 100%;
  padding: 12px 14px;
  border: none;
  border-bottom: 1px solid var(--border);
  border-radius: 0;
  background: transparent;
  font-size: 15px;
  outline: none;
}

.switcher-input:focus {
  border-bottom-color: var(--accent);
}

.switcher-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
}

.switcher-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
}

.switcher-item.active {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.switcher-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
}

.switcher-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
}

.switcher-dot.working {
  background: var(--accent);
}

.switcher-dot.question {
  background: var(--warning);
}

.switcher-dot.done {
  background: var(--green);
}

.switcher-dot.error {
  background: var(--danger);
}

.switcher-title {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: 13px;
}

.switcher-draft {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--text-faint);
}

.switcher-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  color: var(--text-faint);
  font-size: 11px;
  white-space: nowrap;
}

.switcher-status,
.switcher-time {
  flex-shrink: 0;
  color: var(--text-dim);
}

.switcher-cwd {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-high);
  border: 1px solid var(--border);
  color: var(--text-dim);
  font-size: 11px;
}

.switcher-empty {
  margin: 0;
  padding: 14px 10px;
  color: var(--text-faint);
  font-size: 13px;
  text-align: center;
}

.switcher-foot {
  flex-shrink: 0;
  margin: 0;
  padding: 6px 12px;
  border-top: 1px solid var(--border);
  color: var(--text-faint);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 720px) {
  .switcher-backdrop {
    padding: 8px;
  }

  .switcher {
    max-height: 88%;
  }

  .switcher-input {
    min-height: 46px;
    padding: 10px 12px;
    font-size: 16px;
  }

  .switcher-item {
    min-height: 42px;
    padding: 9px 10px;
  }

  .switcher-title {
    font-size: 15px;
  }

  .switcher-meta {
    font-size: 12px;
  }
}
</style>
