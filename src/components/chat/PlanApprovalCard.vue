<script setup lang="ts">
import { computed } from "vue";
import DOMPurify from "dompurify";
import { marked } from "marked";

import { approvePlan, resolvePermission } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";

const props = defineProps<{ tab: SessionTab }>();

const planMarkdown = computed(() => {
  const data = props.tab.pendingPermission?.inputData as { plan?: string } | undefined;
  return data?.plan ?? "";
});
// План - markdown от модели: санитизируем перед v-html, как в AssistantMessage.
const renderedPlan = computed(() => DOMPurify.sanitize(marked.parse(planMarkdown.value) as string));
</script>

<template>
  <div class="plan-card">
    <div class="plan-title">Claude предлагает план</div>
    <div class="plan-body" v-html="renderedPlan" />
    <div class="plan-actions">
      <button class="deny" @click="resolvePermission(tab.id, false)">Отклонить</button>
      <button class="approve" @click="approvePlan(tab.id, 'default')">Одобрить</button>
      <button class="approve" @click="approvePlan(tab.id, 'acceptEdits')">+ авто-правка файлов</button>
      <button class="approve accent" @click="approvePlan(tab.id, 'auto')">+ auto mode</button>
    </div>
  </div>
</template>

<style scoped>
.plan-card {
  margin: 0 16px 10px;
  padding: 12px 14px;
  background: var(--glass-panel);
  border: 1px solid var(--blue);
  border-radius: var(--radius);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.plan-title {
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.plan-body {
  max-height: 34vh;
  overflow-y: auto;
  padding: 10px 12px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  line-height: 1.5;
  font-size: 13px;
}

.plan-body :deep(h1),
.plan-body :deep(h2),
.plan-body :deep(h3) {
  margin: 0.5em 0 0.3em;
  font-size: 14px;
}

.plan-body :deep(p) {
  margin: 0.35em 0;
}

.plan-body :deep(ul),
.plan-body :deep(ol) {
  margin: 0.35em 0;
  padding-left: 1.4em;
}

.plan-body :deep(code) {
  font-family: var(--mono);
  font-size: 12px;
  background: var(--surface-high);
  padding: 1px 4px;
  border-radius: 4px;
}

.plan-body :deep(pre) {
  background: var(--surface);
  border-radius: 6px;
  padding: 8px 10px;
  overflow-x: auto;
}

.plan-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.deny {
  margin-right: auto;
  padding: 6px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
  font-size: 13px;
}

.approve {
  padding: 6px 14px;
  background: var(--blue-soft);
  border: 1px solid var(--blue);
  border-radius: 6px;
  color: var(--blue);
  font-size: 13px;
}

.approve.accent {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
}
</style>
