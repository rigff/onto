<script setup lang="ts">
import type { CheckpointInfo } from "../../lib/api/checkpoints";
import {
  checkpointFilesLabel,
  checkpointKindLabel,
  formatCheckpointTime,
} from "../../lib/modules/checkpoint-format";

/** Список точек отката сессии: время, вид снимка и число файлов. */
defineProps<{ items: CheckpointInfo[]; selectedId: string }>();
const emit = defineEmits<{ select: [id: string] }>();
</script>

<template>
  <ul class="checkpoint-list" aria-label="Точки отката сессии">
    <li v-for="item in items" :key="item.id">
      <button
        type="button"
        class="checkpoint-list-item"
        :class="{ selected: item.id === selectedId }"
        :aria-pressed="item.id === selectedId"
        @click="emit('select', item.id)"
      >
        <span class="checkpoint-list-time">{{ formatCheckpointTime(item.createdAtMs) }}</span>
        <span class="checkpoint-list-kind">{{ checkpointKindLabel(item.kind) }}</span>
        <span class="checkpoint-list-files">{{ checkpointFilesLabel(item.fileCount) }}</span>
      </button>
    </li>
  </ul>
</template>

<style scoped>
.checkpoint-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 164px;
  margin: 0;
  padding: 4px;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.checkpoint-list-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.checkpoint-list-item:hover {
  color: var(--text);
  background: var(--hover);
}

.checkpoint-list-item.selected {
  color: var(--text);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

/* На синем фоне выбранной строки бледный текст не дотягивает до контраста. */
.checkpoint-list-item.selected .checkpoint-list-kind,
.checkpoint-list-item.selected .checkpoint-list-files {
  color: var(--text-dim);
}

.checkpoint-list-item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.checkpoint-list-time {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  color: var(--text);
  font-weight: 500;
}

.checkpoint-list-kind {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
}

.checkpoint-list-files {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
}

@media (max-width: 720px) {
  .checkpoint-list-item {
    min-height: 42px;
    font-size: 13px;
  }

  .checkpoint-list-files {
    font-size: 12px;
  }
}
</style>
