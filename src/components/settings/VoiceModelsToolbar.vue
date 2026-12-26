<script setup lang="ts">
import Icon from "../ui/Icon.vue";

const query = defineModel<string>("query", { required: true });
defineProps<{ refreshing: boolean }>();
const emit = defineEmits<{ refresh: [] }>();
</script>

<template>
  <div class="toolbar">
    <input v-model="query" class="search" placeholder="Поиск по языку или названию модели" aria-label="Поиск по голосовым моделям" />
    <button class="refresh" :disabled="refreshing" @click="emit('refresh')">
      <Icon name="refresh" :size="14" :class="{ spinning: refreshing }" />
      Обновить
    </button>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  gap: 8px;
  padding: 16px 20px 12px;
}

.search {
  flex: 1;
  min-width: 0;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  font-size: 13px;
  outline: none;
}

.search:focus {
  border-color: var(--accent);
}

.refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
  white-space: nowrap;
}

.refresh:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--text-faint);
}

.refresh:disabled {
  opacity: 0.5;
  cursor: default;
}

.spinning {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .toolbar {
    padding: 16px 14px 12px;
  }

  .search,
  .refresh {
    min-height: 42px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinning {
    animation: none;
  }
}
</style>
