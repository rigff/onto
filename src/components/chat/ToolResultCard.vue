<script setup lang="ts">
import { computed, ref } from "vue";

import { isChatExpanded, rememberChatExpanded } from "../../lib/modules/chat-expanded";
import { oneLine } from "../../lib/modules/tool-format";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = withDefaults(defineProps<{ message: DisplayMessage; nested?: boolean }>(), {
  nested: false,
});

const expanded = ref(isChatExpanded(props.message.id));
// Первая непустая строка результата видна и в свернутом виде, как в терминале.
const firstLine = computed(
  () => props.message.text.split("\n").find((line) => line.trim().length > 0) ?? "",
);
const preview = computed(() => oneLine(firstLine.value, 140));

function toggle(): void {
  expanded.value = !expanded.value;
  rememberChatExpanded(props.message.id, expanded.value);
}
</script>

<template>
  <div class="tool-result" :class="{ error: message.isError, nested }">
    <button
      class="result-header"
      v-tooltip="firstLine || undefined"
      :aria-expanded="expanded"
      @click="toggle"
    >
      <Icon class="row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="result-label">{{ message.isError ? "Результат (ошибка)" : "Результат" }}</span>
      <span v-if="preview" class="result-preview">{{ preview }}</span>
    </button>
    <Transition name="fold">
      <div v-if="expanded" class="result-fold fold">
        <div class="fold-inner">
          <pre class="result-text">{{ message.text }}</pre>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.tool-result {
  border: 1px dashed var(--border);
  border-radius: 8px;
  overflow: hidden;
}

/* Вложенный в карточку вызова результат: без своей рамки, живет в ее теле. */
.tool-result.nested {
  border: none;
  border-radius: 0;
  background: transparent;
}

.tool-result.error {
  border-color: var(--danger);
}

/* Вложенная ошибка без рамки опознается по красной подложке шапки. */
.tool-result.nested.error .result-header {
  background: var(--danger-soft);
}

.result-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 12px;
  background: transparent;
  border: none;
  color: var(--text-faint);
  font-size: 12px;
  text-align: left;
  overflow: hidden;
}

.result-header:hover {
  background: var(--hover);
}

.result-header:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent);
}

.chevron {
  color: var(--text-faint);
  flex-shrink: 0;
}

.result-label {
  flex-shrink: 0;
}

.error .result-label {
  color: var(--danger);
}

.result-preview {
  color: var(--text-faint);
  font-family: var(--mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.result-text {
  margin: 0;
  padding: 10px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-dim);
  font-size: 12px;
  max-height: 240px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 720px) {
  .result-header {
    min-height: 42px;
    padding: 9px 12px;
    font-size: 13px;
  }

  .result-text {
    font-size: 13px;
  }
}
</style>
