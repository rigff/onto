<script setup lang="ts">
import { ref } from "vue";

import { formatClock } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import ImageViewer from "./ImageViewer.vue";

defineProps<{ message: DisplayMessage }>();

const openedImage = ref<string | null>(null);
</script>

<template>
  <div class="user-message">
    <div class="bubble">
      <div v-if="message.images?.length" class="images">
        <button
          v-for="(source, index) in message.images"
          :key="index"
          class="image-button"
          title="Открыть изображение на весь экран"
          @click="openedImage = source"
        >
          <img :src="source" class="image" alt="Вложение" />
        </button>
      </div>
      <div v-if="message.text" class="text">{{ message.text }}</div>
    </div>
    <span v-if="message.timestampMs" class="message-time">{{ formatClock(message.timestampMs) }}</span>
    <ImageViewer v-if="openedImage" :src="openedImage" alt="Вложение" @close="openedImage = null" />
  </div>
</template>

<style scoped>
.user-message {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.message-time {
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.bubble {
  max-width: 72%;
  padding: 9px 14px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 16px 16px 4px 16px;
}

.images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.images + .text {
  margin-top: 8px;
}

.image-button {
  display: inline-flex;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  cursor: zoom-in;
}

.image-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.image {
  max-width: 260px;
  max-height: 260px;
  border-radius: 8px;
  border: 1px solid var(--border);
}

.text {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
