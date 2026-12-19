<script setup lang="ts">
import { ref } from "vue";

import { reloadSession } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import Composer from "./Composer.vue";
import MessageList from "./MessageList.vue";
import ModelSwitcher from "./ModelSwitcher.vue";
import PermissionCard from "./PermissionCard.vue";
import PlanApprovalCard from "./PlanApprovalCard.vue";
import QuestionCard from "./QuestionCard.vue";
import QueuePanel from "./QueuePanel.vue";
import SessionTitle from "./SessionTitle.vue";
import StatusBar from "./StatusBar.vue";
import TasksPanel from "./TasksPanel.vue";

const props = defineProps<{ tab: SessionTab }>();

const reloading = ref(false);

/** Перечитывает историю с диска: подхватывает параллельные изменения из терминала. */
async function reload(): Promise<void> {
  if (reloading.value) return;
  reloading.value = true;
  try {
    await reloadSession(props.tab.id);
  } finally {
    reloading.value = false;
  }
}
</script>

<template>
  <section class="session-view">
    <header class="session-header">
      <div class="session-info">
        <SessionTitle :tab="tab" />
        <span class="session-cwd" :title="tab.cwd">{{ tab.cwd }}</span>
      </div>
      <div class="session-actions">
        <ModelSwitcher :tab="tab" />
        <button
          class="reload"
          :class="{ spinning: reloading }"
          :disabled="tab.busy"
          title="Обновить сессию: перечитать историю с диска"
          @click="reload"
        >
          <Icon name="refresh" :size="14" />
        </button>
      </div>
    </header>
    <MessageList :tab="tab" />
    <QuestionCard
      v-if="tab.pendingPermission?.toolName === 'AskUserQuestion'"
      :key="tab.pendingPermission.requestId"
      :tab="tab"
    />
    <PlanApprovalCard
      v-else-if="tab.pendingPermission?.toolName === 'ExitPlanMode'"
      :key="tab.pendingPermission.requestId"
      :tab="tab"
    />
    <PermissionCard v-else-if="tab.pendingPermission" :tab="tab" />
    <TasksPanel v-if="tab.tasks.length > 0" :tasks="tab.tasks" />
    <QueuePanel v-if="tab.queued.length > 0" :items="tab.queued" />
    <Composer :tab="tab" />
    <StatusBar :tab="tab" />
  </section>
</template>

<style scoped>
.session-view {
  /* Контейнер для адаптивных правил потомков: по его ширине прячутся
     мини-карта, чипы статус-бара и подсказки инструментов. */
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.session-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--border);
  background: transparent;
}

.session-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.session-cwd {
  font-size: 12px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.session-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.reload {
  display: inline-flex;
  align-items: center;
  padding: 5px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--text-faint);
}

.reload:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-high);
  border-color: var(--border);
}

.reload:disabled {
  opacity: 0.4;
  cursor: default;
}

.reload.spinning :deep(svg) {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
