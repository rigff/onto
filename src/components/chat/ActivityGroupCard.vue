<script setup lang="ts">
import { computed, ref } from "vue";

import {
  actionsLabel,
  elementsLabel,
  errorsLabel,
  stepsLabel,
  summarizeActivity,
} from "../../lib/modules/activity-summary";
import { activitySummaryStyle } from "../../lib/modules/chat-activity";
import { buildFlatEntries } from "../../lib/modules/chat-entries";
import { formatDuration } from "../../lib/modules/timestamps";
import { displayToolName } from "../../lib/modules/tool-format";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";
import ThinkingBlock from "./ThinkingBlock.vue";
import ToolGroupCard from "./ToolGroupCard.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";

const props = defineProps<{ items: DisplayMessage[] }>();

const expanded = ref(false);
const summary = computed(() => summarizeActivity(props.items));
const innerEntries = computed(() => buildFlatEntries(props.items));

const durationLabel = computed(() =>
  summary.value.totalDurationMs > 0 ? formatDuration(summary.value.totalDurationMs) : "",
);

/** Часть итоговой подписи: ключ держит элемент при пересборке, значение
 *  прокручивается в RollingCount при изменении. Живые счетчики (токены
 *  стримящихся размышлений) меняются слишком часто - идут без анимации. */
interface SummaryPart {
  key: string;
  text: string;
  live?: boolean;
}

/** Правые итоги для стиля "сводка": действия, ошибки, токены и время. */
const summaryParts = computed<SummaryPart[]>(() => {
  const parts: SummaryPart[] = [];
  if (summary.value.actionCount > 0) {
    parts.push({ key: "actions", text: actionsLabel(summary.value.actionCount) });
  }
  if (summary.value.errorCount > 0) {
    parts.push({ key: "errors", text: errorsLabel(summary.value.errorCount) });
  }
  if (summary.value.thinkingTokens > 0) {
    parts.push({ key: "tokens", text: `${summary.value.thinkingTokens} ток.`, live: true });
  }
  if (durationLabel.value) parts.push({ key: "duration", text: durationLabel.value });
  return parts;
});

/** Строка в духе терминального Claude Code: "Работал 1м 34с · 3 шага". */
const cliParts = computed<SummaryPart[]>(() => {
  const verb = summary.value.actionCount > 0 ? "Работал" : "Думал";
  const parts: SummaryPart[] = [
    { key: "work", text: durationLabel.value ? `${verb} ${durationLabel.value}` : verb },
  ];
  if (summary.value.actionCount > 0) {
    parts.push({ key: "steps", text: stepsLabel(summary.value.actionCount) });
  }
  if (summary.value.errorCount > 0) {
    parts.push({ key: "errors", text: errorsLabel(summary.value.errorCount) });
  }
  if (summary.value.thinkingTokens > 0) {
    parts.push({ key: "tokens", text: `${summary.value.thinkingTokens} ток.`, live: true });
  }
  return parts;
});

const minimalParts = computed<SummaryPart[]>(() => {
  const parts: SummaryPart[] = [
    { key: "hidden", text: `Скрыто ${elementsLabel(props.items.length)}` },
  ];
  if (summary.value.thinkingTokens > 0) {
    parts.push({ key: "tokens", text: `${summary.value.thinkingTokens} ток.`, live: true });
  }
  if (durationLabel.value) parts.push({ key: "duration", text: durationLabel.value });
  return parts;
});
</script>

<template>
  <div class="activity-group">
    <button
      class="activity-header"
      :title="expanded ? 'Свернуть активность' : 'Развернуть активность'"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <template v-if="activitySummaryStyle === 'summary'">
        <TransitionGroup name="activity-chip" tag="span" class="activity-composition">
          <span v-for="tool in summary.toolCounts" :key="`tool-${tool.name}`" class="activity-chip">
            <span class="activity-tool" :class="tool.tone">{{ displayToolName(tool.name) }}</span>
            <span class="activity-count"> ×<RollingCount :value="tool.count" /></span>
          </span>
          <span v-if="summary.thinkingCount > 0" key="thinking" class="activity-chip">
            <span class="activity-thinking">Размышления</span>
            <span class="activity-count"> ×<RollingCount :value="summary.thinkingCount" /></span>
          </span>
        </TransitionGroup>
        <span class="activity-total">
          <template v-for="(part, index) in summaryParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <template v-if="part.live">{{ part.text }}</template>
            <RollingCount v-else :value="part.text" />
          </template>
        </span>
      </template>
      <template v-else-if="activitySummaryStyle === 'cli'">
        <span class="activity-glyph">✻</span>
        <span class="activity-cli">
          <template v-for="(part, index) in cliParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <template v-if="part.live">{{ part.text }}</template>
            <RollingCount v-else :value="part.text" />
          </template>
        </span>
      </template>
      <template v-else>
        <span class="activity-minimal">
          <template v-for="(part, index) in minimalParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <template v-if="part.live">{{ part.text }}</template>
            <RollingCount v-else :value="part.text" />
          </template>
        </span>
      </template>
    </button>
    <TransitionGroup v-if="expanded" name="activity-entry" tag="div" class="activity-body">
      <div v-for="entry in innerEntries" :key="entry.key" class="activity-entry">
        <ToolGroupCard v-if="entry.kind === 'toolGroup'" :items="entry.items" />
        <ToolUseCard
          v-else-if="entry.kind === 'message' && entry.message.kind === 'tool_use'"
          :message="entry.message"
        />
        <ToolResultCard
          v-else-if="entry.kind === 'message' && entry.message.kind === 'tool_result'"
          :message="entry.message"
        />
        <ThinkingBlock
          v-else-if="entry.kind === 'message' && entry.message.kind === 'thinking'"
          :message="entry.message"
        />
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.activity-group {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}

.activity-header {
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

.activity-header:hover {
  background: var(--hover);
}

.chevron {
  color: var(--text-faint);
  flex-shrink: 0;
}

.activity-composition {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-sep {
  color: var(--text-faint);
}

/* Новый инструмент в сводке появляется мягко, а не вставкой посреди строки. */
.activity-chip {
  display: inline-block;
}

.activity-chip + .activity-chip::before {
  content: ", ";
  color: var(--text-faint);
}

.activity-chip-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.activity-chip-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.activity-chip-leave-active {
  transition: opacity 0.12s ease;
}

.activity-chip-leave-to {
  opacity: 0;
}

.activity-tool.tone-green {
  color: var(--green);
}

.activity-tool.tone-orange {
  color: var(--orange);
}

.activity-count {
  color: var(--text-dim);
}

.activity-thinking {
  color: var(--text-dim);
  font-family: var(--font);
  font-style: italic;
}

.activity-total {
  margin-left: auto;
  padding-left: 12px;
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
}

.activity-glyph {
  color: var(--accent);
  flex-shrink: 0;
}

.activity-cli,
.activity-minimal {
  color: var(--text-dim);
  font-family: var(--font);
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.activity-body {
  border-top: 1px solid var(--border);
  background: var(--bg);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.activity-body > * {
  flex-shrink: 0;
}

.activity-entry {
  min-width: 0;
}

.activity-entry-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.activity-entry-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

@container (max-width: 500px) {
  .activity-total {
    display: none;
  }
}
</style>
