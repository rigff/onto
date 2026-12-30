<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { closeSearch, searchOpen, searchQuery } from "../../lib/modules/session-search";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ matches: number; current: number }>();
const emit = defineEmits<{ navigate: [direction: 1 | -1] }>();

const inputElement = ref<HTMLInputElement | null>(null);

/** Счетчик: "2 из 7", пустой запрос молчит, при нуле честно говорит об этом. */
const counterText = computed(() => {
  if (!searchQuery.value.trim()) return "";
  if (props.matches === 0) return "Нет совпадений";
  return `${props.current + 1} из ${props.matches}`;
});

watch(
  searchOpen,
  async (open) => {
    if (!open) return;
    await nextTick();
    inputElement.value?.focus();
    inputElement.value?.select();
  },
  { immediate: true },
);
</script>

<template>
  <Transition name="search-pop">
    <div
      v-if="searchOpen"
      class="session-search"
      role="search"
      aria-label="Поиск по сессии"
      @keydown.esc.stop.prevent="closeSearch"
    >
      <Icon class="search-icon" name="search" :size="14" />
      <input
        ref="inputElement"
        v-model="searchQuery"
        class="search-input"
        type="text"
        placeholder="Поиск по сессии"
        aria-label="Текст для поиска"
        spellcheck="false"
        @keydown.enter.exact.prevent="emit('navigate', 1)"
        @keydown.enter.shift.prevent="emit('navigate', -1)"
      />
      <span class="search-count" role="status" aria-live="polite">{{ counterText }}</span>
      <button
        class="search-step"
        v-tooltip="'Предыдущее совпадение (Shift+Enter, Shift+F3)'"
        aria-label="Предыдущее совпадение"
        :disabled="matches === 0"
        @click="emit('navigate', -1)"
      >
        <Icon name="arrowUp" :size="12" />
      </button>
      <button
        class="search-step"
        v-tooltip="'Следующее совпадение (Enter, F3)'"
        aria-label="Следующее совпадение"
        :disabled="matches === 0"
        @click="emit('navigate', 1)"
      >
        <Icon name="arrowDown" :size="12" />
      </button>
      <button
        class="search-close"
        v-tooltip="'Закрыть поиск (Esc)'"
        aria-label="Закрыть поиск"
        @click="closeSearch"
      >
        <Icon name="x" :size="12" />
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.session-search {
  position: absolute;
  top: 10px;
  right: 70px;
  z-index: 9;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
}

.search-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.search-input {
  width: 180px;
  padding: 3px 4px;
  background: transparent;
  border: none;
  outline: none;
  font-size: 13px;
}

.search-count {
  min-width: 68px;
  padding: 0 2px;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-align: right;
}

.search-step,
.search-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    opacity 0.15s ease,
    transform 0.12s ease;
}

.search-step:hover:not(:disabled),
.search-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.search-step:disabled {
  opacity: 0.35;
  cursor: default;
}

.search-step:active:not(:disabled),
.search-close:active {
  transform: scale(0.9);
}

/* Строка выезжает справа, откуда пришла: сдвиг и мягкое торможение на
   входе, обратно уходит чуть быстрее и короче, чтобы не задерживать взгляд. */
.search-pop-enter-active {
  transition:
    opacity 0.16s ease,
    transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

.search-pop-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.14s ease-in;
}

.search-pop-enter-from,
.search-pop-leave-to {
  opacity: 0;
  transform: translateX(16px) scale(0.98);
  transform-origin: right center;
}

@container (max-width: 560px) {
  .session-search {
    left: 12px;
    right: 12px;
  }

  .search-input {
    flex: 1;
    min-width: 0;
    width: auto;
  }

  .search-count {
    min-width: 0;
  }
}

@media (max-width: 720px) {
  .session-search {
    top: 6px;
    padding: 3px 4px;
  }

  .search-input {
    min-height: 42px;
    font-size: 16px;
  }

  .search-step,
  .search-close {
    width: 42px;
    height: 42px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  /* Без сдвига, но появление и исчезновение остаются плавными. */
  .search-pop-enter-active {
    transition: opacity 0.14s ease;
  }

  .search-pop-leave-active {
    transition: opacity 0.1s ease;
  }

  .search-pop-enter-from,
  .search-pop-leave-to {
    transform: none;
  }

  .search-step:active:not(:disabled),
  .search-close:active {
    transform: none;
  }
}
</style>
