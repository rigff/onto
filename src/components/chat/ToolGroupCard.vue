<script setup lang="ts">
import { computed, ref } from "vue";

import { displayToolName } from "../../lib/modules/tool-format";
import { formatDuration } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";

const props = defineProps<{ items: DisplayMessage[] }>();

const expanded = ref(false);

interface ToolCount {
  name: string;
  count: number;
  tone: string;
}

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

/** Сводка цепочки: какие инструменты и сколько раз вызывались. */
const toolCounts = computed<ToolCount[]>(() => {
  const counts = new Map<string, number>();
  for (const item of props.items) {
    if (item.kind !== "tool_use") continue;
    const name = item.toolName ?? "tool";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count, tone: toneClass(name) }));
});

const actionCount = computed(() => toolCounts.value.reduce((sum, tool) => sum + tool.count, 0));

/** Сколько результатов цепочки завершилось ошибкой: видно даже в свернутой группе. */
const errorCount = computed(
  () => props.items.filter((item) => item.kind === "tool_result" && item.isError).length,
);

/** Суммарное время инструментов цепочки (по замерам каждого вызова). */
const totalDurationMs = computed(() =>
  props.items.reduce((sum, item) => sum + (item.durationMs ?? 0), 0),
);

function toneClass(name: string): string {
  if (name === "Bash") return "tone-green";
  if (["Edit", "Write", "NotebookEdit"].includes(name)) return "tone-orange";
  return "";
}

/** Склонение: 2 действия, 5 действий. */
function actionsLabel(count: number): string {
  return `${count} ${plural(count, "действие", "действия", "действий")}`;
}

/** Склонение: 1 ошибка, 2 ошибки, 5 ошибок. */
function errorsLabel(count: number): string {
  return `${count} ${plural(count, "ошибка", "ошибки", "ошибок")}`;
}

function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
</script>

<template>
  <div class="tool-group">
    <button class="group-header" :title="`Цепочка вызовов: ${toolCounts.map((tool) => `${tool.name} ×${tool.count}`).join(', ')}`" @click="expanded = !expanded">
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="group-summary">
        <template v-for="(tool, index) in toolCounts" :key="tool.name">
          <span v-if="index > 0" class="group-sep">, </span>
          <span class="group-tool" :class="tool.tone">{{ displayToolName(tool.name) }}</span>
          <span class="group-count"> ×{{ tool.count }}</span>
        </template>
      </span>
      <span class="group-total">
        {{ actionsLabel(actionCount) }}
        <template v-if="errorCount > 0"> · <span class="group-errors">{{ errorsLabel(errorCount) }}</span></template>
        <template v-if="totalDurationMs > 0"> · {{ formatDuration(totalDurationMs) }}</template>
      </span>
    </button>
    <div v-if="expanded" class="group-body">
      <ToolUseCard
        v-for="pair in chain.pairs"
        :key="pair.key"
        :message="pair.use"
        :result="pair.result"
      />
      <ToolResultCard v-for="orphan in chain.orphans" :key="orphan.id" :message="orphan" />
    </div>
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

.group-sep {
  color: var(--text-faint);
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

@container (max-width: 500px) {
  .group-total {
    display: none;
  }
}
</style>
