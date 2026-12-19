<script setup lang="ts">
import { computed, ref } from "vue";

import { oneLine } from "../../lib/modules/tool-format";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";

const props = withDefaults(defineProps<{ message: DisplayMessage; nested?: boolean }>(), {
  nested: false,
});

const expanded = ref(false);
// Первая непустая строка результата видна и в свернутом виде, как в терминале.
const preview = computed(() => {
  const firstLine = props.message.text.split("\n").find((line) => line.trim().length > 0) ?? "";
  return oneLine(firstLine, 140);
});
</script>

<template>
  <div class="tool-result" :class="{ error: message.isError, nested }">
    <button class="result-header" @click="expanded = !expanded">
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="result-label">{{ message.isError ? "Результат (ошибка)" : "Результат" }}</span>
      <span v-if="preview" class="result-preview">{{ preview }}</span>
    </button>
    <pre v-if="expanded" class="result-text">{{ message.text }}</pre>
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
  background: var(--surface-high);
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
</style>
