<script setup lang="ts">
import { ref } from "vue";

import { formatClock, formatDuration } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";

defineProps<{ message: DisplayMessage }>();

const expanded = ref(false);
</script>

<template>
  <div class="thinking">
    <button class="thinking-header" @click="expanded = !expanded">
      <Icon class="row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span>{{ message.streaming ? "Размышляет..." : "Размышления" }}</span>
      <span v-if="message.durationMs !== undefined" class="thinking-duration">
        {{ formatDuration(message.durationMs) }}
      </span>
      <span
        v-if="message.thinkingTokens"
        class="thinking-tokens"
        title="Оценка токенов размышлений"
      >
        {{ message.thinkingTokens }} ток.
      </span>
      <span class="thinking-size">{{ message.text.length }} симв.</span>
      <span v-if="message.timestampMs && !message.streaming" class="message-time">
        {{ formatClock(message.timestampMs) }}
      </span>
    </button>
    <pre v-if="expanded" class="thinking-text">{{ message.text }}</pre>
  </div>
</template>

<style scoped>
.thinking-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0;
  background: transparent;
  border: none;
  color: var(--text-faint);
  font-size: 12px;
  font-style: italic;
}

.thinking-header:hover {
  color: var(--text-dim);
}

.thinking-duration {
  color: var(--text-dim);
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.thinking-tokens {
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}

.thinking-size {
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}

.message-time {
  color: var(--text-faint);
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.thinking-text {
  margin: 6px 0 0;
  padding: 10px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-dim);
  font-size: 12px;
  max-height: 280px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-style: italic;
}
</style>
