<script setup lang="ts">
import type { DisplayMessage } from "../../lib/types";

defineProps<{ message: DisplayMessage }>();
</script>

<template>
  <div class="command-message">
    <span class="command-chip">{{ message.text }}</span>
  </div>
</template>

<style scoped>
.command-message {
  display: flex;
  justify-content: flex-end;
}

.command-chip {
  padding: 3px 10px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 12px;
  color: var(--accent);
  font-family: var(--mono);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
