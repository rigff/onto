<script setup lang="ts">
import type { QueuedMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";

defineProps<{ items: QueuedMessage[] }>();
</script>

<template>
  <div class="queue-panel">
    <div class="queue-title">
      <Icon name="clock" :size="12" />
      <span>В очереди · {{ items.length }}</span>
    </div>
    <div v-for="item in items" :key="item.id" class="queue-item">
      <span class="queue-text">{{ item.text || "(изображение)" }}</span>
      <span v-if="item.images?.length" class="queue-images">+{{ item.images.length }} фото</span>
    </div>
  </div>
</template>

<style scoped>
.queue-panel {
  border-top: 1px solid var(--border);
  background: var(--surface-high);
  padding: 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.queue-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}

.queue-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 13px;
  color: var(--text-dim);
}

.queue-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.queue-images {
  color: var(--text-faint);
  font-size: 12px;
  flex-shrink: 0;
}
</style>
