<script setup lang="ts">
import { computed, ref } from "vue";

import { compactSummaryBody, compactSummaryStatsLabel } from "../../lib/modules/compact-summary";
import { formatClock } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import AssistantMessage from "./AssistantMessage.vue";

const props = defineProps<{ message: DisplayMessage }>();

const expanded = ref(false);

/** Резюме без обвязки CLI рендерится тем же markdown, что ответы модели. */
const bodyMessage = computed<DisplayMessage>(() => ({
  id: `${props.message.id}-body`,
  kind: "assistant",
  text: compactSummaryBody(props.message.text),
}));

const statsLabel = computed(() => compactSummaryStatsLabel(props.message.compactStats));
</script>

<template>
  <div class="compact-summary">
    <button class="compact-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
      <Icon class="row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="compact-title">Контекст диалога сжат</span>
      <span v-if="statsLabel" class="compact-meta compact-stats">{{ statsLabel }}</span>
      <span class="compact-meta compact-size">{{ message.text.length.toLocaleString("ru-RU") }} симв.</span>
      <span v-if="message.timestampMs" class="compact-meta compact-time">
        {{ formatClock(message.timestampMs) }}
      </span>
    </button>
    <Transition name="fold">
      <div v-if="expanded" class="compact-fold fold">
        <div class="fold-inner">
          <div class="compact-body">
            <AssistantMessage :message="bodyMessage" />
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.compact-summary {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--code-bg);
}

.compact-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  background: transparent;
  border: none;
  color: var(--text-dim);
  font-size: 12px;
  text-align: left;
  overflow: hidden;
}

.compact-toggle:hover {
  color: var(--text);
}

.compact-title {
  color: var(--text);
  font-weight: 600;
  white-space: nowrap;
}

.compact-meta {
  min-width: 0;
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.compact-body {
  max-height: min(420px, calc(var(--viewport-h, 100vh) * 55 / 100));
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px 14px 10px;
  border-top: 1px solid var(--border);
  border-radius: 0 0 7px 7px;
  background: var(--surface);
}

@container (max-width: 560px) {
  .compact-size,
  .compact-time {
    display: none;
  }
}

@container (max-width: 480px) {
  .compact-body {
    max-height: calc(var(--viewport-h, 100vh) * 60 / 100);
  }
}

@media (max-width: 720px) {
  .compact-toggle {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }
}
</style>
