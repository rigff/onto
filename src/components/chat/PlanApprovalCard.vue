<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import DOMPurify from "dompurify";
import { marked } from "marked";

import { approvePlan, resolvePermission } from "../../lib/modules/session-manager";
import { canTakeAutofocus, onArrowNavigate } from "../../lib/modules/ui-focus";
import type { SessionTab } from "../../lib/types";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

const planMarkdown = computed(() => {
  const data = props.tab.pendingPermission?.inputData as { plan?: string } | undefined;
  return data?.plan ?? "";
});
// План - markdown от модели: санитизируем перед v-html, как в AssistantMessage.
const renderedPlan = computed(() => DOMPurify.sanitize(marked.parse(planMarkdown.value) as string));

const approveButton = ref<HTMLButtonElement | null>(null);
const requestId = computed(() => props.tab.pendingPermission?.requestId ?? "");

/** Главное действие плана - обычное «Одобрить»; фокус встает на него. */
watch(
  requestId,
  async (id) => {
    if (!id || !canTakeAutofocus()) return;
    await nextTick();
    approveButton.value?.focus();
  },
  { immediate: true },
);
</script>

<template>
  <div class="plan-card">
    <div class="plan-title">Claude предлагает план</div>
    <div class="plan-body" v-html="renderedPlan" />
    <div class="plan-actions" @keydown="onArrowNavigate">
      <button class="deny" @click="resolvePermission(tab.id, false)">Отклонить</button>
      <button
        class="approve"
        v-tooltip="'Правки файлов будут применяться без подтверждения'"
        @click="approvePlan(tab.id, 'acceptEdits')"
      >
        Разрешить правку файлов
      </button>
      <button
        class="approve"
        v-tooltip="'Автономные решения без остановок, как авто-режим в терминале'"
        @click="approvePlan(tab.id, 'auto')"
      >
        Включить авто-режим
      </button>
      <button ref="approveButton" class="approve accent" @click="approvePlan(tab.id, 'default')">
        Одобрить
      </button>
    </div>
  </div>
</template>

<style scoped>
.plan-card {
  margin: 0 70px 10px 20px;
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
  max-height: calc(var(--viewport-h, 100vh) * 34 / 100);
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

.deny:hover {
  border-color: var(--danger);
  color: var(--danger);
}

/* Варианты одобрения с дополнительными правами - нейтральные; главным
   акцентом выделено обычное «Одобрить». */
.approve {
  padding: 6px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
  font-size: 13px;
}

.approve:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.approve.accent {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
}

.approve.accent:hover {
  color: var(--accent);
  border-color: var(--accent);
}

@container (max-width: 560px) {
  .plan-card {
    margin: 0 16px 10px 20px;
  }
}

@container (max-width: 480px) {
  .plan-card {
    margin: 0 12px 10px;
  }
}

@media (max-width: 720px) {
  .plan-title {
    font-size: 14px;
  }

  .plan-body {
    font-size: 14px;
  }

  .plan-actions {
    flex-wrap: wrap;
  }

  .deny,
  .approve {
    flex: 1 1 auto;
    min-height: 44px;
    padding: 10px 12px;
    font-size: 14px;
  }
}
</style>
