<script setup lang="ts">
import { computed, ref } from "vue";

import type { IconName } from "../../lib/modules/icons";
import { countTasks } from "../../lib/modules/task-tracker";
import type { TaskItem } from "../../lib/types";
import Icon from "../ui/Icon.vue";

const props = defineProps<{ tasks: TaskItem[] }>();

const collapsed = ref(false);
const counts = computed(() => countTasks(props.tasks));

function statusIcon(status: TaskItem["status"]): IconName {
  if (status === "completed") return "check";
  if (status === "in_progress") return "circleDot";
  return "circle";
}
</script>

<template>
  <div class="tasks-panel">
    <button class="tasks-header" @click="collapsed = !collapsed">
      <Icon name="chevron" :size="12" :rotate="collapsed ? 0 : 90" />
      <span>
        {{ counts.total }} задач · {{ counts.completed }} готово ·
        {{ counts.inProgress }} в работе · {{ counts.pending }} открыто
      </span>
    </button>
    <div v-if="!collapsed" class="tasks-list">
      <div v-for="task in tasks" :key="task.id" class="task-row" :class="task.status">
        <span class="task-icon"><Icon :name="statusIcon(task.status)" :size="14" /></span>
        <span class="task-subject">{{ task.subject }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tasks-panel {
  border-top: 1px solid var(--border);
  background: var(--strip);
  padding: 6px 16px;
}

.tasks-header {
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  border: none;
  padding: 2px 0;
  color: var(--text-dim);
  font-size: 12px;
}

.tasks-header:hover {
  color: var(--text);
}

.tasks-list {
  max-height: 160px;
  overflow-y: auto;
  padding: 4px 0 2px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.task-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.task-icon {
  display: inline-flex;
  width: 14px;
  flex-shrink: 0;
}

.task-row.completed {
  color: var(--text-faint);
}

.task-row.completed .task-subject {
  text-decoration: line-through;
}

.task-row.completed .task-icon {
  color: var(--accent);
}

.task-row.in_progress {
  color: var(--text);
}

.task-row.in_progress .task-icon {
  color: var(--warning);
}

.task-row.pending {
  color: var(--text-dim);
}

.task-subject {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
