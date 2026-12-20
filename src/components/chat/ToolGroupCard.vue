<script setup lang="ts">
import { computed, ref } from "vue";

import { actionsLabel, errorsLabel, summarizeActivity } from "../../lib/modules/activity-summary";
import { displayToolName } from "../../lib/modules/tool-format";
import { formatDuration } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";

const props = defineProps<{ items: DisplayMessage[] }>();

const expanded = ref(false);

interface ToolPair {
  key: string;
  use: DisplayMessage;
  result?: DisplayMessage;
}

/**
 * Вызовы в порядке прихода, к каждому подобран его результат по toolUseId.
 * Порядок прихода у параллельных вызовов произвольный, поэтому связываем
 * только по id. Результаты без пары (обрезанный транскрипт) остаются отдельно.
 */
const chain = computed<{ pairs: ToolPair[]; orphans: DisplayMessage[] }>(() => {
  const resultsByToolUseId = new Map<string, DisplayMessage>();
  for (const item of props.items) {
    if (item.kind === "tool_result" && item.toolUseId && !resultsByToolUseId.has(item.toolUseId)) {
      resultsByToolUseId.set(item.toolUseId, item);
    }
  }
  const pairs: ToolPair[] = [];
  const usedResultIds = new Set<string>();
  for (const item of props.items) {
    if (item.kind !== "tool_use") continue;
    const result = item.toolUseId ? resultsByToolUseId.get(item.toolUseId) : undefined;
    if (result) usedResultIds.add(result.id);
    pairs.push({ key: item.id, use: item, result });
  }
  const orphans = props.items.filter(
    (item) => item.kind === "tool_result" && !usedResultIds.has(item.id),
  );
  return { pairs, orphans };
});

/** Сводка цепочки: состав инструментов, ошибки и суммарное время. */
const summary = computed(() => summarizeActivity(props.items));
const toolCounts = computed(() => summary.value.toolCounts);
const actionCount = computed(() => summary.value.actionCount);
const errorCount = computed(() => summary.value.errorCount);
const totalDurationMs = computed(() => summary.value.totalDurationMs);
</script>

<template>
  <div class="tool-group">
    <button class="group-header" :title="`Цепочка вызовов: ${toolCounts.map((tool) => `${tool.name} ×${tool.count}`).join(', ')}`" @click="expanded = !expanded">
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <TransitionGroup name="group-chip" tag="span" class="group-summary">
        <span v-for="tool in toolCounts" :key="`tool-${tool.name}`" class="group-chip">
          <span class="group-tool" :class="tool.tone">{{ displayToolName(tool.name) }}</span>
          <span class="group-count"> ×<RollingCount :value="tool.count" /></span>
        </span>
      </TransitionGroup>
      <span class="group-total">
        <RollingCount :value="actionsLabel(actionCount)" />
        <template v-if="errorCount > 0">
          · <span class="group-errors"><RollingCount :value="errorsLabel(errorCount)" /></span>
        </template>
        <template v-if="totalDurationMs > 0"> · <RollingCount :value="formatDuration(totalDurationMs)" /></template>
      </span>
    </button>
    <TransitionGroup v-if="expanded" name="group-entry" tag="div" class="group-body">
      <ToolUseCard
        v-for="pair in chain.pairs"
        :key="pair.key"
        :message="pair.use"
        :result="pair.result"
      />
      <ToolResultCard v-for="orphan in chain.orphans" :key="orphan.id" :message="orphan" />
    </TransitionGroup>
  </div>
</template>

<style scoped>
.tool-group {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}

.group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 12px;
  background: transparent;
  border: none;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 13px;
  text-align: left;
  overflow: hidden;
}

.group-header:hover {
  background: var(--hover);
}

.chevron {
  color: var(--text-faint);
  flex-shrink: 0;
}

.group-summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-chip {
  display: inline-block;
}

.group-chip + .group-chip::before {
  content: ", ";
  color: var(--text-faint);
}

.group-chip-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.group-chip-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.group-chip-leave-active {
  transition: opacity 0.12s ease;
}

.group-chip-leave-to {
  opacity: 0;
}

.group-tool.tone-green {
  color: var(--green);
}

.group-tool.tone-orange {
  color: var(--orange);
}

.group-count {
  color: var(--text-dim);
}

.group-total {
  margin-left: auto;
  padding-left: 12px;
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
}

.group-errors {
  color: var(--danger);
  font-weight: 500;
}

.group-body {
  border-top: 1px solid var(--border);
  background: var(--bg);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.group-entry-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.group-entry-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

@container (max-width: 500px) {
  .group-total {
    display: none;
  }
}
</style>
