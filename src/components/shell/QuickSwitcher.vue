<script setup lang="ts">
import { computed, ref } from "vue";

import { useQuickSwitcher } from "../../lib/composables/useQuickSwitcher";
import {
  closeQuickSwitcher,
  paletteMode,
  quickSwitcherOpen,
} from "../../lib/modules/quick-switcher";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const dialogElement = ref<HTMLElement | null>(null);
const listElement = ref<HTMLElement | null>(null);
const { query, activeIndex, entries, groups, activeOptionId, onInputKeydown, select, hoverItem } =
  useQuickSwitcher({
    dialog: dialogElement,
    list: listElement,
  });

/** Окно одно, но наборы строго разные: Ctrl+P - сессии, Ctrl+K - команды. */
const labels = computed(() =>
  paletteMode.value === "sessions"
    ? {
        dialog: "Переход к сессии",
        placeholder: "Сессия: имя или папка",
        input: "Поиск по сессиям",
        list: "Сессии",
      }
    : {
        dialog: "Палитра команд",
        placeholder: "Команда: действие, git, автопилот…",
        input: "Поиск команд",
        list: "Команды",
      },
);
</script>

<template>
  <Transition name="overlay-dialog">
    <div v-if="quickSwitcherOpen" class="switcher-backdrop" @click.self="closeQuickSwitcher">
      <div
        ref="dialogElement"
        class="switcher"
        role="dialog"
        aria-modal="true"
        :aria-label="labels.dialog"
      >
        <input
          v-model="query"
          class="switcher-input"
          :placeholder="labels.placeholder"
          :aria-label="labels.input"
          role="combobox"
          aria-autocomplete="list"
          aria-controls="switcher-list"
          aria-expanded="true"
          :aria-activedescendant="activeOptionId"
          spellcheck="false"
          @keydown="onInputKeydown"
        />
        <div
          id="switcher-list"
          ref="listElement"
          class="switcher-list"
          role="listbox"
          :aria-label="labels.list"
        >
          <template v-for="group in groups" :key="group.kind">
            <template v-if="group.items.length > 0">
              <p class="switcher-group" role="presentation">{{ group.label }}</p>
              <button
                v-for="item in group.items"
                :id="`switcher-option-${item.index}`"
                :key="item.entry.id"
                class="switcher-item"
                :class="{
                  active: item.index === activeIndex,
                  disabled: item.entry.kind === 'command' && item.entry.disabled,
                }"
                role="option"
                :aria-selected="item.index === activeIndex"
                :aria-disabled="item.entry.kind === 'command' && item.entry.disabled ? 'true' : undefined"
                :disabled="item.entry.kind === 'command' && item.entry.disabled"
                @mousemove="hoverItem(item.index)"
                @click="select(item.index)"
              >
                <span v-if="item.entry.kind === 'command'" class="switcher-command">
                  <Icon class="switcher-command-icon row-icon" :name="item.entry.icon" :size="13" />
                  <span class="switcher-title">{{ item.entry.title }}</span>
                  <span class="switcher-command-meta">
                    <span
                      v-if="item.entry.selected"
                      class="switcher-command-check"
                      role="img"
                      aria-label="Текущий выбор"
                      v-tooltip="'Текущий выбор'"
                    >
                      <Icon name="check" :size="12" />
                    </span>
                    <span v-if="item.entry.hint" class="switcher-command-hint">{{ item.entry.hint }}</span>
                    <kbd v-if="item.entry.shortcut" class="switcher-kbd">{{ item.entry.shortcut }}</kbd>
                  </span>
                </span>
                <template v-else>
                  <span class="switcher-title-line">
                    <span
                      v-if="item.entry.entry.status && item.entry.entry.status !== 'idle'"
                      class="switcher-dot"
                      :class="item.entry.entry.status"
                      aria-hidden="true"
                    />
                    <span class="switcher-title">{{ item.entry.entry.title }}</span>
                    <span
                      v-if="item.entry.entry.draft"
                      class="switcher-draft"
                      role="img"
                      aria-label="Есть неотправленный черновик"
                      v-tooltip="'Есть неотправленный черновик'"
                    >
                      <Icon name="pencil" :size="11" />
                    </span>
                  </span>
                  <span class="switcher-meta">
                    <span v-if="item.entry.entry.open" class="switcher-badge">
                      {{ item.entry.entry.active ? "сейчас" : "открыта" }}
                    </span>
                    <span v-if="item.entry.entry.statusLabel" class="switcher-status">
                      {{ item.entry.entry.statusLabel }}
                    </span>
                    <span v-if="item.entry.entry.timeLabel" class="switcher-time">
                      {{ item.entry.entry.timeLabel }}
                    </span>
                    <span class="switcher-cwd">{{ item.entry.entry.cwd }}</span>
                  </span>
                </template>
              </button>
            </template>
          </template>
          <p v-if="entries.length === 0" class="switcher-empty">Ничего не найдено</p>
        </div>
        <p class="switcher-foot">Стрелки - выбрать, Enter - выполнить, Esc - закрыть</p>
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

/* Заголовок группы: подпись без верхнего регистра, как метки секций. */
.switcher-group {
  margin: 6px 0 2px;
  padding: 2px 10px;
  color: var(--text-faint);
  font-size: 11px;
  font-weight: 600;
}

.switcher-group:first-child {
  margin-top: 0;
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

.switcher-item.disabled {
  opacity: 0.48;
  cursor: default;
}

.switcher-command {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.switcher-command-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.switcher-command .switcher-title {
  flex: 0 1 auto;
  min-width: 0;
}

.switcher-command-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  margin-left: auto;
}

.switcher-command-check {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--accent);
}

.switcher-command-hint {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-size: 11px;
}

.switcher-kbd {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 11px;
  white-space: nowrap;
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

  .switcher-command-hint {
    display: none;
  }

  .switcher-group {
    padding: 2px 8px;
    font-size: 12px;
  }
}
</style>
