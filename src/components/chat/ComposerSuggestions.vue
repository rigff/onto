<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

import type { CommandSuggestion } from "../../lib/modules/slash-commands";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{
  /** Набранный текст: по нему подсвечивается совпавшая часть команды. */
  text: string;
  visible: boolean;
  slashVisible: boolean;
  slashSuggestions: CommandSuggestion[];
  fileSuggestions: string[];
  suggestionIndex: number;
}>();

defineEmits<{
  applySlash: [command: string];
  applyFile: [path: string];
}>();

const listElement = ref<HTMLElement | null>(null);

// Активная подсказка может уйти за видимую часть списка: догоняем прокруткой.
watch(
  () => props.suggestionIndex,
  async () => {
    await nextTick();
    listElement.value
      ?.querySelector<HTMLElement>(".suggestion.active")
      ?.scrollIntoView({ block: "nearest" });
  },
);
</script>

<template>
  <Transition name="panel-pop">
    <div v-if="visible" ref="listElement" class="suggestions">
      <template v-if="slashVisible">
        <button
          v-for="(command, index) in slashSuggestions"
          :key="command.name"
          class="suggestion"
          :class="{ active: index === suggestionIndex }"
          @mousedown.prevent="$emit('applySlash', command.name)"
        >
          <span class="suggestion-line">
            <span class="suggestion-name">
              <span class="suggestion-match">{{ command.name.slice(0, text.length) }}</span>{{ command.name.slice(text.length) }}
            </span>
            <span v-if="command.argumentHint" class="suggestion-arg">{{ command.argumentHint }}</span>
          </span>
          <span
            v-if="command.description"
            class="suggestion-description"
            v-tooltip="command.description"
          >
            {{ command.description }}
          </span>
        </button>
      </template>
      <template v-else>
        <button
          v-for="(path, index) in fileSuggestions"
          :key="path"
          class="suggestion suggestion-file"
          :class="{ active: index === suggestionIndex }"
          @mousedown.prevent="$emit('applyFile', path)"
        >
          <span class="suggestion-name">{{ path }}</span>
        </button>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
.suggestions {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  max-height: 280px;
  overflow-y: auto;
}

.suggestion {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 8px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 13px;
  text-align: left;
  min-width: 0;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.suggestion:not(.active):hover {
  background: var(--hover);
  color: var(--text);
}

.suggestion.active {
  background: var(--accent-soft);
  color: var(--text);
}

.suggestion-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.suggestion-match {
  color: var(--accent);
  font-weight: 600;
}

.suggestion-arg {
  color: var(--text-faint);
  font-size: 12px;
}

.suggestion-description {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.suggestion-file {
  font-family: var(--mono);
}

/* Подсказки появляются мягко, а не рывком. */
.panel-pop-enter-active,
.panel-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.panel-pop-enter-from,
.panel-pop-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (max-width: 720px) {
  .suggestions {
    max-height: calc(var(--viewport-h, 100vh) * 42 / 100);
    padding: 6px;
    border-radius: 12px;
  }

  .suggestion {
    gap: 2px;
    min-height: 42px;
    padding: 10px 10px;
    border-radius: 10px;
    font-size: 15px;
  }

  .suggestion-arg,
  .suggestion-description {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .suggestion {
    transition: none;
  }

  .panel-pop-enter-from,
  .panel-pop-leave-to {
    transform: none;
  }
}
</style>
