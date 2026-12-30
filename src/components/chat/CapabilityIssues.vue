<script setup lang="ts">
import type { CapabilityIssue } from "../../lib/api/capabilities";

/** Сломанные конфиги возможностей (B9): файл и причина, чтобы ошибка в
 *  .mcp.json или ~/.claude.json была видна, а не терялась молча. */
defineProps<{ issues: CapabilityIssue[] }>();
</script>

<template>
  <div v-if="issues.length > 0" class="caps-issues" role="alert">
    <p class="caps-issues-title">Сломанные конфиги</p>
    <div v-for="issue in issues" :key="issue.source" class="caps-issue">
      <code class="caps-issue-source">{{ issue.source }}</code>
      <span class="caps-issue-message">{{ issue.message }}</span>
    </div>
  </div>
</template>

<style scoped>
.caps-issues {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  border-radius: 10px;
  background: var(--danger-soft);
}

.caps-issues-title {
  margin: 0;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.caps-issue {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  line-height: 1.4;
}

.caps-issue-source {
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
  word-break: break-all;
}

.caps-issue-message {
  color: var(--text);
  word-break: break-word;
}

@media (max-width: 720px) {
  .caps-issues-title,
  .caps-issue {
    font-size: 13px;
  }
}
</style>
