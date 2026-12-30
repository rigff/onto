<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { useStickyHeader } from "../../lib/composables/useStickyHeader";
import { actionsLabel, errorsLabel, summarizeActivity } from "../../lib/modules/activity-summary";
import {
  expandAllGroups,
  isChatExpanded,
  rememberChatExpanded,
  toggleAllChatGroups,
} from "../../lib/modules/chat-expanded";
import { useStableMessageKeys } from "../../lib/modules/chat-stable-keys";
import { formatDuration } from "../../lib/modules/timestamps";
import { displayToolName } from "../../lib/modules/tool-format";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ items: DisplayMessage[] }>();

const stableKey = useStableMessageKeys();
const groupKey = computed(() => stableKey("group", props.items[0]?.id));
const expanded = ref(isChatExpanded(groupKey.value));
const { bindHeader, headerStyle, revealHeaderAfterCollapse } = useStickyHeader();

function setExpanded(next: boolean): void {
  expanded.value = next;
  rememberChatExpanded(groupKey.value, next);
}

function onToggle(event: MouseEvent): void {
  if (event.shiftKey) {
    toggleAllChatGroups(!expanded.value);
    return;
  }
  const collapsing = expanded.value;
  setExpanded(!expanded.value);
  if (collapsing) void revealHeaderAfterCollapse();
}

watch(expandAllGroups, (signal) => {
  if (signal) setExpanded(signal.expanded);
});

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

interface GroupChip {
  key: string;
  label: string;
  tone: string;
  count: number;
  comma: boolean;
}

const chips = computed<GroupChip[]>(() =>
  toolCounts.value.map((tool, index) => ({
    key: `tool-${tool.name}`,
    label: displayToolName(tool.name),
    tone: tool.tone,
    count: tool.count,
    comma: index > 0,
  })),
);

/** Состав цепочки уже виден в шапке: подсказка только про Shift+клик. */
const headerTitle = computed<TooltipContent>(() => ({
  description: expanded.value
    ? "Shift+клик - свернуть все группы ленты"
    : "Shift+клик - раскрыть все группы ленты",
}));
</script>

<template>
  <div class="tool-group" :class="{ expanded }">
    <button
      :ref="bindHeader"
      class="group-header"
      :style="headerStyle"
      v-tooltip="headerTitle"
      :aria-expanded="expanded"
      @click="onToggle"
    >
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="group-summary">
        <TransitionGroup name="group-chip" tag="span">
          <span v-for="chip in chips" :key="chip.key" class="group-chip">
            <span v-if="chip.comma" class="group-comma">, </span>
            <span class="group-tool" :class="chip.tone">{{ chip.label }}</span>
            <span class="group-count"> ×<RollingCount :value="chip.count" /></span>
          </span>
        </TransitionGroup>
      </span>
      <span class="group-tail">
        <span v-if="errorCount > 0" class="group-errors">{{ errorsLabel(errorCount) }}</span>
        <span class="group-total">
          <RollingCount :value="actionsLabel(actionCount)" />
          <template v-if="totalDurationMs > 0"> · <RollingCount :value="formatDuration(totalDurationMs)" /></template>
        </span>
      </span>
    </button>
    <Transition name="fold">
      <div v-if="expanded" class="group-fold fold">
        <div class="fold-inner">
          <TransitionGroup name="group-entry" tag="div" class="group-body">
            <ToolUseCard
              v-for="pair in chain.pairs"
              :key="pair.key"
              :message="pair.use"
              :result="pair.result"
            />
            <ToolResultCard v-for="orphan in chain.orphans" :key="orphan.id" :message="orphan" />
          </TransitionGroup>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.tool-group {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  /* clip обрезает скругленные углы, но, в отличие от hidden, не делает
     карточку скролл-контейнером: иначе липкая шапка не прилипала бы к ленте. */
  overflow: clip;
}

.group-header {
  position: sticky;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 12px;
  /* Непрозрачный фон: под прилипшей шапкой проезжает тело группы. */
  background: var(--surface);
  border: none;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 13px;
  text-align: left;
  overflow: hidden;
}

/* Линия между шапкой и телом остается на шапке, чтобы не уезжать с телом. */
.tool-group.expanded > .group-header {
  border-bottom: 1px solid var(--border);
}

.group-header:hover {
  background: var(--hover);
}

.group-header:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent);
}

.chevron {
  color: var(--text-faint);
  flex-shrink: 0;
}

.group-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-chip {
  display: inline-block;
}

.group-comma {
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

.group-tail {
  margin-left: auto;
  padding-left: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.group-total {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
}

.group-errors {
  color: var(--danger);
  font-family: var(--font);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.group-body {
  background: var(--strip);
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

@media (prefers-reduced-motion: reduce) {
  .group-chip-enter-from,
  .group-entry-enter-from {
    transform: none;
  }
}

@media (max-width: 720px) {
  .group-header {
    min-height: 44px;
    padding: 10px 12px;
    font-size: 14px;
  }

  .chevron {
    width: 15px;
    height: 15px;
  }

  .group-errors {
    font-size: 13px;
  }
}
</style>
