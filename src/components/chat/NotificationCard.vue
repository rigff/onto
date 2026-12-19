<script setup lang="ts">
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";

defineProps<{ message: DisplayMessage }>();
</script>

<template>
  <div class="notification">
    <Icon class="notification-icon" name="bell" :size="14" />
    <span class="notification-text">{{ message.text }}</span>
  </div>
</template>

<style scoped>
.notification {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 10px;
  border-left: 2px solid var(--warning);
  color: var(--text-dim);
  font-size: 12px;
}

.notification-icon {
  margin-top: 2px;
  color: var(--warning);
}

.notification-text {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
