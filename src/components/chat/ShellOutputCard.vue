<script setup lang="ts">
import type { DisplayMessage } from "../../lib/types";

defineProps<{ message: DisplayMessage }>();
</script>

<template>
  <div class="shell-output" :class="{ error: message.isError }">
    <div v-if="message.streaming" class="shell-running">Выполняется...</div>
    <pre v-else-if="message.text" class="shell-text">{{ message.text }}</pre>
    <span v-else class="shell-empty">нет вывода</span>
    <span v-if="!message.streaming && message.exitCode" class="shell-exit">
      код выхода {{ message.exitCode }}
    </span>
  </div>
</template>

<style scoped>
.shell-output {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--code-bg);
  max-height: 320px;
  overflow-y: auto;
}

.shell-output.error {
  border-color: var(--danger);
}

.shell-text {
  margin: 0;
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
}

.shell-output.error .shell-text {
  color: var(--danger);
}

.shell-running,
.shell-empty {
  color: var(--text-faint);
  font-size: 12px;
}

.shell-running {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.shell-running::before {
  content: "";
  width: 12px;
  height: 12px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.shell-exit {
  color: var(--danger);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .shell-running::before {
    animation: none;
  }
}
</style>
