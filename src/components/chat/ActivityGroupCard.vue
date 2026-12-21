<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import {
  actionsLabel,
  errorsLabel,
  stepsLabel,
  summarizeActivity,
  thinkingsLabel,
} from "../../lib/modules/activity-summary";
import { activitySummaryStyle } from "../../lib/modules/chat-activity";
import { buildFlatEntries } from "../../lib/modules/chat-entries";
import {
  expandAllGroups,
  forgetChatExpanded,
  isChatExpanded,
  rememberChatExpanded,
  toggleAllChatGroups,
} from "../../lib/modules/chat-expanded";
import { formatCount } from "../../lib/modules/format-count";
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

const groupKey = computed(() => `activity-${props.items[0]?.id ?? ""}`);
const summary = computed(() => summarizeActivity(props.items));
const innerEntries = computed(() => buildFlatEntries(props.items));

/** Ключи вложенных записей: по ним видно, раскрывал ли пользователь
 *  что-то внутри, пока хвост был плоским (F16). */
function innerKeys(): string[] {
  return innerEntries.value.map((entry) => entry.key);
}

// Раскрытие переживает пересборку ленты: если пользователь раскрывал
// карточку внутри живого хвоста, группа стартует раскрытой.
const expanded = ref(isChatExpanded(groupKey.value) || innerKeys().some(isChatExpanded));

function setExpanded(next: boolean): void {
  expanded.value = next;
  rememberChatExpanded(groupKey.value, next);
  if (!next) forgetChatExpanded(innerKeys());
}

function onToggle(event: MouseEvent): void {
  if (event.shiftKey) {
    toggleAllChatGroups(!expanded.value);
    return;
  }
  setExpanded(!expanded.value);
}

watch(expandAllGroups, (signal) => {
  if (signal) setExpanded(signal.expanded);
});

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
  title?: string;
}

const tokensLabel = computed(() =>
  summary.value.thinkingTokens > 0 ? `${formatCount(summary.value.thinkingTokens)} ток.` : "",
);

/** Правые итоги для стиля "сводка": действия, токены и время (ошибка - отдельным бейджем). */
const summaryParts = computed<SummaryPart[]>(() => {
  const parts: SummaryPart[] = [];
  if (summary.value.actionCount > 0) {
    parts.push({ key: "actions", text: actionsLabel(summary.value.actionCount) });
  }
  if (tokensLabel.value) {
    parts.push({ key: "tokens", text: tokensLabel.value, live: true, title: "Оценка токенов размышлений" });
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
  if (tokensLabel.value) {
    parts.push({ key: "tokens", text: tokensLabel.value, live: true, title: "Оценка токенов размышлений" });
  }
  return parts;
});

const minimalParts = computed<SummaryPart[]>(() => {
  // Та же модель счета, что и в других стилях: действия - это вызовы
  // инструментов; без вызовов считаем размышления.
  const hidden =
    summary.value.actionCount > 0
      ? `Скрыто ${actionsLabel(summary.value.actionCount)}`
      : summary.value.thinkingCount > 0
        ? `Скрыто ${thinkingsLabel(summary.value.thinkingCount)}`
        : "Скрыто";
  const parts: SummaryPart[] = [{ key: "hidden", text: hidden }];
  if (tokensLabel.value) {
    parts.push({ key: "tokens", text: tokensLabel.value, live: true, title: "Оценка токенов размышлений" });
  }
  if (durationLabel.value) parts.push({ key: "duration", text: durationLabel.value });
  return parts;
});

interface CompositionChip {
  key: string;
  label: string;
  tone?: string;
  thinking: boolean;
  count: number;
  comma: boolean;
}

const compositionChips = computed<CompositionChip[]>(() => {
  const chips: CompositionChip[] = summary.value.toolCounts.map((tool) => ({
    key: `tool-${tool.name}`,
    label: displayToolName(tool.name),
    tone: tool.tone,
    thinking: false,
    count: tool.count,
    comma: false,
  }));
  if (summary.value.thinkingCount > 0) {
    chips.push({
      key: "thinking",
      label: "Размышления",
      thinking: true,
      count: summary.value.thinkingCount,
      comma: false,
    });
  }
  return chips.map((chip, index) => ({ ...chip, comma: index > 0 }));
});

const headerTitle = computed(() => {
  const parts = compositionChips.value.map((chip) => `${chip.label} ×${chip.count}`);
  if (summary.value.actionCount > 0) parts.push(actionsLabel(summary.value.actionCount));
  if (summary.value.errorCount > 0) parts.push(errorsLabel(summary.value.errorCount));
  if (tokensLabel.value) parts.push(tokensLabel.value);
  if (durationLabel.value) parts.push(durationLabel.value);
  return `Активность: ${parts.join(" · ")} (Shift+клик - все группы)`;
});

// Обрезанный в узкой колонке состав получает явный счетчик скрытых чипов.
const compositionList = ref<HTMLElement | null>(null);
const hiddenChips = ref(0);
let chipObserver: ResizeObserver | undefined;

function measureHiddenChips(): void {
  const list = compositionList.value;
  if (!list) {
    hiddenChips.value = 0;
    return;
  }
  const clipRight = list.getBoundingClientRect().right;
  let hidden = 0;
  for (const chip of Array.from(list.querySelectorAll(".activity-chip"))) {
    if (chip.getBoundingClientRect().right > clipRight + 0.5) hidden += 1;
  }
  hiddenChips.value = hidden;
}

onMounted(() => {
  measureHiddenChips();
  if (typeof ResizeObserver !== "undefined" && compositionList.value) {
    chipObserver = new ResizeObserver(measureHiddenChips);
    chipObserver.observe(compositionList.value);
  }
});

onBeforeUnmount(() => chipObserver?.disconnect());

watch(
  () => [activitySummaryStyle.value, compositionChips.value.length, props.items.length],
  () => {
    void nextTick(measureHiddenChips);
  },
);
</script>

<template>
  <div class="activity-group">
    <button
      class="activity-header"
      :title="headerTitle"
      :aria-expanded="expanded"
      @click="onToggle"
    >
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <template v-if="activitySummaryStyle === 'summary'">
        <span ref="compositionList" class="activity-composition">
          <TransitionGroup name="activity-chip" tag="span">
            <span v-for="chip in compositionChips" :key="chip.key" class="activity-chip">
              <span v-if="chip.comma" class="activity-comma">, </span>
              <span v-if="chip.thinking" class="activity-thinking">{{ chip.label }}</span>
              <span v-else class="activity-tool" :class="chip.tone">{{ chip.label }}</span>
              <span class="activity-count"> ×<RollingCount :value="chip.count" /></span>
            </span>
          </TransitionGroup>
        </span>
        <span v-if="hiddenChips > 0" class="activity-more" :title="`Скрыто чипов: ${hiddenChips}`">
          +{{ hiddenChips }}
        </span>
      </template>
      <template v-else-if="activitySummaryStyle === 'cli'">
        <span class="activity-glyph" aria-hidden="true">✻</span>
        <span class="activity-cli">
          <template v-for="(part, index) in cliParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <span :title="part.title">
              <template v-if="part.live">{{ part.text }}</template>
              <RollingCount v-else :value="part.text" />
            </span>
          </template>
        </span>
      </template>
      <template v-else>
        <span class="activity-minimal">
          <template v-for="(part, index) in minimalParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <span :title="part.title">
              <template v-if="part.live">{{ part.text }}</template>
              <RollingCount v-else :value="part.text" />
            </span>
          </template>
        </span>
      </template>
      <span class="activity-tail">
        <span v-if="summary.errorCount > 0" class="activity-error-badge">
          {{ errorsLabel(summary.errorCount) }}
        </span>
        <span v-if="activitySummaryStyle === 'summary'" class="activity-total">
          <template v-for="(part, index) in summaryParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <span :title="part.title">
              <template v-if="part.live">{{ part.text }}</template>
              <RollingCount v-else :value="part.text" />
            </span>
          </template>
        </span>
      </span>
    </button>
    <TransitionGroup v-if="expanded" name="activity-entry" tag="div" class="activity-body">
      <div v-for="entry in innerEntries" :key="entry.key" class="activity-entry">
        <ToolGroupCard v-if="entry.kind === 'toolGroup'" :items="entry.items" />
        <ToolUseCard
          v-else-if="entry.kind === 'toolCall'"
          :message="entry.message"
          :result="entry.result"
        />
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

.activity-header:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent);
}

.chevron {
  color: var(--text-faint);
  flex-shrink: 0;
}

.activity-composition {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-more {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.activity-sep {
  color: var(--text-faint);
}

/* Новый инструмент в сводке появляется мягко, а не вставкой посреди строки. */
.activity-chip {
  display: inline-block;
}

.activity-comma {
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

.activity-tail {
  margin-left: auto;
  padding-left: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.activity-total {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
}

.activity-error-badge {
  color: var(--danger);
  font-family: var(--font);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.activity-glyph {
  color: var(--text-dim);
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
  background: var(--strip);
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

@media (prefers-reduced-motion: reduce) {
  .activity-chip-enter-active,
  .activity-chip-leave-active,
  .activity-entry-enter-active {
    transition: none;
  }
}

@media (max-width: 720px) {
  .activity-header {
    min-height: 44px;
    padding: 10px 12px;
    font-size: 14px;
  }

  .chevron {
    width: 15px;
    height: 15px;
  }

  .activity-error-badge {
    font-size: 13px;
  }
}
</style>
