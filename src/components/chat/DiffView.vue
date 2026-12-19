<script setup lang="ts">
import type { DiffLine } from "../../lib/modules/diff";

defineProps<{ lines: DiffLine[]; filePath: string }>();
</script>

<template>
  <div class="diff-view">
    <div class="diff-file">{{ filePath }}</div>
    <div class="diff-lines">
      <div v-for="(line, index) in lines" :key="index" class="diff-line" :class="line.kind">
        <span class="diff-sign">{{ line.kind === "add" ? "+" : line.kind === "del" ? "-" : " " }}</span>
        <span class="diff-text">{{ line.text }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-view {
  font-family: var(--mono);
  font-size: 12px;
}

.diff-file {
  padding: 6px 12px;
  color: var(--text-faint);
  border-bottom: 1px solid var(--border);
}

.diff-lines {
  max-height: 360px;
  overflow: auto;
  padding: 4px 0;
}

.diff-line {
  display: flex;
  white-space: pre;
  padding: 0 12px 0 8px;
  line-height: 1.5;
}

.diff-sign {
  width: 14px;
  flex-shrink: 0;
  color: var(--text-faint);
}

.diff-line.add {
  background: var(--green-soft);
  color: var(--green);
}

.diff-line.add .diff-sign {
  color: var(--green);
}

.diff-line.del {
  background: rgba(243, 139, 168, 0.12);
  color: var(--danger);
}

.diff-line.del .diff-sign {
  color: var(--danger);
}

.diff-line.same {
  color: var(--text-dim);
}
</style>
