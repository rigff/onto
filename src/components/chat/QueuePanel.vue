<script setup lang="ts">
import { computed } from "vue";

import { removeQueuedMessage } from "../../lib/modules/session-manager";
import type { QueuedMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";

const props = defineProps<{ tabId: string; items: QueuedMessage[] }>();

/** Скрытый контекст (shell-команды) в панели очереди не показываем. */
const visibleItems = computed(() => props.items.filter((item) => !item.hidden));
</script>

<template>
  <Transition name="panel-slide">
    <div v-if="visibleItems.length > 0" class="queue-panel">
      <div class="queue-title">
        <Icon name="clock" :size="12" />
        <span>В очереди · <RollingCount :value="visibleItems.length" /></span>
      </div>
      <div v-for="item in visibleItems" :key="item.id" class="queue-item">
        <span class="queue-text">{{ item.text || "(изображение)" }}</span>
        <span v-if="item.images?.length" class="queue-images">+{{ item.images.length }} фото</span>
        <button
          class="queue-remove"
          :aria-label="`Убрать из очереди: ${item.text || 'изображение'}`"
          title="Убрать из очереди"
          @click="removeQueuedMessage(tabId, item.id)"
        >
          <Icon name="x" :size="12" />
        </button>
      </div>
    </div>
  </Transition>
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
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-dim);
}

.queue-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-faint);
}

.queue-remove:hover {
  color: var(--text);
  background: var(--hover-strong);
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

.panel-slide-enter-active,
.panel-slide-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.panel-slide-enter-from,
.panel-slide-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (max-width: 720px) {
  .queue-panel {
    padding: 8px 12px;
  }

  .queue-title {
    font-size: 13px;
  }
}
</style>
