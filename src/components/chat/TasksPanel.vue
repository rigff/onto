<script setup lang="ts">
import { computed, ref } from "vue";

import type { IconName } from "../../lib/modules/icons";
import { countTasks } from "../../lib/modules/task-tracker";
import type { TaskItem } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";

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
  <Transition name="panel-slide">
    <div v-if="tasks.length > 0" class="tasks-panel">
      <button class="tasks-header" :aria-expanded="!collapsed" @click="collapsed = !collapsed">
        <Icon class="tasks-chevron" name="chevron" :size="12" :rotate="collapsed ? 0 : 90" />
        <span>
          <RollingCount :value="counts.total" /> задач ·
          <RollingCount :value="counts.completed" /> готово ·
          <RollingCount :value="counts.inProgress" /> в работе ·
          <RollingCount :value="counts.pending" /> открыто
        </span>
      </button>
      <div class="tasks-collapse" :class="{ open: !collapsed }">
        <div class="tasks-collapse-inner">
          <div class="tasks-list">
            <div v-for="task in tasks" :key="task.id" class="task-row" :class="task.status">
              <span class="task-icon"><Icon :name="statusIcon(task.status)" :size="14" /></span>
              <span class="task-subject">{{ task.subject }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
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

.tasks-chevron {
  transition: transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

/* Разворот списка: строка сетки едет от 0fr к высоте содержимого, поэтому
   панель раскрывается плавно, без рывка layout-ом. */
.tasks-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 0.22s cubic-bezier(0.2, 0.9, 0.3, 1),
    opacity 0.18s ease;
}

.tasks-collapse.open {
  grid-template-rows: 1fr;
  opacity: 1;
}

.tasks-collapse-inner {
  overflow: hidden;
  min-height: 0;
  transform: translateY(-4px);
  transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.tasks-collapse.open .tasks-collapse-inner {
  transform: translateY(0);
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

.panel-slide-enter-active,
.panel-slide-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.panel-slide-enter-from,
.panel-slide-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
