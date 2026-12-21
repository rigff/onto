<script setup lang="ts">
import { computed } from "vue";

import { activityCollapseMode } from "../../lib/modules/chat-activity";
import { buildChatEntries } from "../../lib/modules/chat-entries";
import type { DisplayMessage, SubagentRun } from "../../lib/types";
import ActivityGroupCard from "./ActivityGroupCard.vue";
import AssistantMessage from "./AssistantMessage.vue";
import StreamingMessage from "./StreamingMessage.vue";
import ThinkingBlock from "./ThinkingBlock.vue";
import ToolGroupCard from "./ToolGroupCard.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";

const props = defineProps<{ run: SubagentRun }>();

/** Стримящиеся размышления подагента: ленивый текст, как в основной ленте. */
const streamingThinkingMessage = computed<DisplayMessage | null>(() => {
  const block = props.run.log.streamingThinking;
  if (!block) return null;
  return {
    id: block.id,
    kind: "thinking",
    streaming: true,
    timestampMs: block.startedAt,
    get text() {
      return block.text;
    },
    get thinkingTokens() {
      return props.run.log.thinkingTokens;
    },
  };
});

const entries = computed(() =>
  buildChatEntries(props.run.log.messages, {
    collapseMode: activityCollapseMode.value,
    liveTurn: props.run.log.busy,
    streamingThinking: streamingThinkingMessage.value,
  }),
);

const statusLabel = computed(() =>
  props.run.status === "running"
    ? "выполняется…"
    : props.run.status === "error"
      ? "завершился с ошибкой"
      : "завершён",
);
</script>

<template>
  <div class="subagent-log">
    <div class="subagent-head">
      <span class="subagent-title">Подагент</span>
      <span class="subagent-status" :class="run.status">{{ statusLabel }}</span>
    </div>
    <div class="subagent-entries">
      <template v-for="entry in entries" :key="entry.key">
        <ActivityGroupCard
          v-if="entry.kind === 'activityGroup'"
          :items="entry.items"
          :live="entry.live"
        />
        <ToolGroupCard v-else-if="entry.kind === 'toolGroup'" :items="entry.items" />
        <ToolUseCard
          v-else-if="entry.kind === 'toolCall'"
          :message="entry.message"
          :result="entry.result"
        />
        <template v-else>
          <AssistantMessage v-if="entry.message.kind === 'assistant'" :message="entry.message" />
          <ThinkingBlock v-else-if="entry.message.kind === 'thinking'" :message="entry.message" />
          <ToolUseCard v-else-if="entry.message.kind === 'tool_use'" :message="entry.message" />
          <ToolResultCard
            v-else-if="entry.message.kind === 'tool_result'"
            :message="entry.message"
          />
          <div v-else-if="entry.message.kind === 'user'" class="subagent-prompt">
            {{ entry.message.text }}
          </div>
        </template>
      </template>
      <StreamingMessage v-if="run.log.streamingText" :block="run.log.streamingText" />
    </div>
  </div>
</template>

<style scoped>
.subagent-log {
  padding: 8px;
  border-bottom: 1px solid var(--border);
  background: var(--strip);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.subagent-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-family: var(--font);
  font-size: 12px;
  color: var(--text-faint);
}

.subagent-title {
  color: var(--text-dim);
  font-weight: 600;
}

.subagent-status.running {
  color: var(--accent);
}

.subagent-status.error {
  color: var(--danger);
}

.subagent-entries {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.subagent-entries > * {
  flex-shrink: 0;
}

.subagent-prompt {
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 180px;
  overflow: auto;
}
</style>
