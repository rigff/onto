<script setup lang="ts">
import { computed } from "vue";

import { parseCommandUsageList } from "../../lib/modules/command-output";
import type { DisplayMessage } from "../../lib/types";

const props = defineProps<{ message: DisplayMessage }>();
const usage = computed(() => parseCommandUsageList(props.message.text));
</script>

<template>
  <div class="command-output">
    <template v-if="usage">
      <div class="usage-header">{{ usage.header }}</div>
      <div class="usage-rows">
        <template v-for="row in usage.rows" :key="row.key">
          <code class="usage-key">{{ row.key }}</code>
          <span class="usage-values">{{ row.values.join(" | ") }}</span>
        </template>
      </div>
    </template>
    <pre v-else class="command-output-text">{{ message.text }}</pre>
  </div>
</template>

<style scoped>
/* Ответ на слеш-команду: stdout CLI, а не markdown-ответ модели. */
.command-output {
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--code-bg);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.55;
  color: var(--text);
}

.command-output-text {
  margin: 0;
  font: inherit;
  white-space: pre-wrap;
  word-break: break-word;
}

.usage-header {
  margin-bottom: 6px;
  color: var(--text-dim);
}

.usage-rows {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: 16px;
  row-gap: 2px;
  align-items: baseline;
}

.usage-key {
  font-family: inherit;
  color: var(--text);
}

.usage-values {
  color: var(--text-dim);
  overflow-wrap: anywhere;
}

@media (max-width: 720px) {
  .command-output {
    padding: 10px 12px;
  }

  .command-output-text {
    font-size: 13px;
    overflow-x: auto;
  }
}
</style>
