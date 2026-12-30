<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { useStickyHeader } from "../../lib/composables/useStickyHeader";
import {
  actionsLabel,
  errorsLabel,
  stepsLabel,
  summarizeActivity,
  thinkingsLabel,
  toolToneClass,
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
import { useStableMessageKeys } from "../../lib/modules/chat-stable-keys";
import { formatCount } from "../../lib/modules/format-count";
import { formatDuration, formatElapsedSeconds } from "../../lib/modules/timestamps";
import { runningStep } from "../../lib/modules/tool-activity";
import { displayToolName } from "../../lib/modules/tool-format";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";
import ThinkingBlock from "./ThinkingBlock.vue";
import ToolGroupCard from "./ToolGroupCard.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ items: DisplayMessage[]; live?: boolean }>();

const stableKey = useStableMessageKeys();
const groupKey = computed(() => stableKey("activity", props.items[0]?.id));
const summary = computed(() => summarizeActivity(props.items));
const innerEntries = computed(() => buildFlatEntries(props.items));

/** Ключи вложенных записей: по ним видно, раскрывал ли пользователь
 *  что-то внутри, пока хвост был плоским (F16). */
function innerKeys(): string[] {
  return innerEntries.value.map((entry) => {
    if (entry.kind === "toolGroup") return stableKey("group", entry.items[0]?.id);
    return stableKey("message", entry.key);
  });
}

// Раскрытие переживает пересборку ленты: если пользователь раскрывал
// карточку внутри живого хвоста, группа стартует раскрытой.
const expanded = ref(isChatExpanded(groupKey.value) || innerKeys().some(isChatExpanded));
const { bindHeader, headerStyle, revealHeaderAfterCollapse } = useStickyHeader();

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
  const collapsing = expanded.value;
  setExpanded(!expanded.value);
  if (collapsing) void revealHeaderAfterCollapse();
}

watch(expandAllGroups, (signal) => {
  if (signal) setExpanded(signal.expanded);
});

/** Живое время: пока ход идет, длительность на шапке тикает раз в секунду. */
const nowMs = ref(Date.now());
let tickTimer: number | undefined;

function stopTicker(): void {
  if (tickTimer !== undefined) window.clearInterval(tickTimer);
  tickTimer = undefined;
}

watch(
  () => props.live === true,
  (live) => {
    stopTicker();
    if (!live) return;
    nowMs.value = Date.now();
    tickTimer = window.setInterval(() => {
      nowMs.value = Date.now();
    }, 1000);
  },
  { immediate: true },
);

onBeforeUnmount(stopTicker);

/** Текущий незавершенный шаг живого хвоста (с временем начала). */
const running = computed(() => (props.live ? runningStep(props.items) : null));

/** Что идет в живом хвосте прямо сейчас: инструмент или размышление. */
const currentStep = computed(() => {
  const step = running.value;
  if (!step) return null;
  if (step.kind === "thinking") return { text: "Думает", tone: undefined };
  return { text: displayToolName(step.toolName), tone: toolToneClass(step.toolName) };
});

/** Сумма завершенных шагов плюс живое время текущего незавершенного. */
const totalDurationMs = computed(() => {
  const base = summary.value.totalDurationMs;
  if (!props.live) return base;
  const startedAt = running.value?.startedAtMs;
  return startedAt !== undefined ? base + Math.max(0, nowMs.value - startedAt) : base;
});

const durationLabel = computed(() => {
  if (totalDurationMs.value <= 0) return "";
  // В живом заголовке целые секунды тикают ровно раз в секунду.
  return props.live
    ? formatElapsedSeconds(totalDurationMs.value)
    : formatDuration(totalDurationMs.value);
});

/** Живое время текущего шага: в cli-шапке "Bash 12 с" - секунды именно
 *  этого вызова, а не сумма всей активности группы. */
const liveStepDurationMs = computed(() => {
  const startedAt = running.value?.startedAtMs;
  return startedAt !== undefined ? Math.max(0, nowMs.value - startedAt) : 0;
});

const cliDurationLabel = computed(() => {
  if (props.live && running.value?.startedAtMs !== undefined) {
    return formatElapsedSeconds(liveStepDurationMs.value);
  }
  return durationLabel.value;
});

/** Часть итоговой подписи: ключ держит элемент при пересборке, значение
 *  прокручивается в RollingCount при изменении. Живые счетчики (токены
 *  стримящихся размышлений) меняются слишком часто - идут без анимации. */
interface SummaryPart {
  key: string;
  text: string;
  live?: boolean;
  title?: string;
  /** Цветная метка в начале части (имя инструмента), сам текст - обычный. */
  lead?: string;
  /** Цветовая метка инструмента (Bash - зеленый, правки - оранжевый). */
  tone?: string;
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

/** Строка в духе терминального Claude Code: "Работал 1м 34с · 3 шага".
 *  Пока ход идет, вместо итога - текущий шаг: "Bash 55 с · 25 шагов". */
const cliParts = computed<SummaryPart[]>(() => {
  const hasActions = summary.value.actionCount > 0;
  const fallback = props.live
    ? hasActions
      ? "Работает"
      : "Думает"
    : hasActions
      ? "Работал"
      : "Думал";
  const current = currentStep.value;
  const verb = current?.text ?? fallback;
  const parts: SummaryPart[] = [
    {
      key: "work",
      lead: verb,
      text: cliDurationLabel.value,
      tone: current?.tone,
    },
  ];
  if (hasActions) parts.push({ key: "steps", text: stepsLabel(summary.value.actionCount) });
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

/** Состав и числа уже видны в шапке, поэтому подсказка - только про
 *  скрытое действие Shift+клик, без пересказа строки. */
const headerTitle = computed<TooltipContent>(() => ({
  description: expanded.value
    ? "Shift+клик - свернуть все группы ленты"
    : "Shift+клик - раскрыть все группы ленты",
}));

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
  <div class="activity-group" :class="{ expanded }">
    <button
      :ref="bindHeader"
      class="activity-header"
      :style="headerStyle"
      v-tooltip="headerTitle"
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
        <span v-if="hiddenChips > 0" class="activity-more" v-tooltip="`Скрыто чипов: ${hiddenChips}`">
          +{{ hiddenChips }}
        </span>
      </template>
      <template v-else-if="activitySummaryStyle === 'cli'">
        <span class="activity-glyph" aria-hidden="true">✻</span>
        <span class="activity-cli">
          <template v-for="(part, index) in cliParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <span v-tooltip="part.title">
              <template v-if="part.lead">
                <RollingCount :value="part.lead" :class="part.tone" /><template v-if="part.text">{{ " " }}</template>
              </template>
              <template v-if="part.live">{{ part.text }}</template>
              <RollingCount v-else-if="part.text" :value="part.text" />
            </span>
          </template>
        </span>
      </template>
      <template v-else>
        <span class="activity-minimal">
          <template v-for="(part, index) in minimalParts" :key="part.key">
            <span v-if="index > 0" class="activity-sep"> · </span>
            <span v-tooltip="part.title">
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
            <span v-tooltip="part.title">
              <template v-if="part.live">{{ part.text }}</template>
              <RollingCount v-else :value="part.text" />
            </span>
          </template>
        </span>
      </span>
    </button>
    <Transition name="fold">
      <div v-if="expanded" class="activity-fold fold">
        <div class="fold-inner">
          <TransitionGroup name="activity-entry" tag="div" class="activity-body">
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
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.activity-group {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  /* clip обрезает скругленные углы, но, в отличие от hidden, не делает
     карточку скролл-контейнером: иначе липкая шапка не прилипала бы к ленте. */
  overflow: clip;
}

.activity-header {
  position: sticky;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 12px;
  /* Непрозрачный фон: под прилипшей шапкой проезжает тело блока. */
  background: var(--surface);
  border: none;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 13px;
  text-align: left;
  overflow: hidden;
}

/* Линия между шапкой и телом остается на шапке, чтобы не уезжать с телом. */
.activity-group.expanded > .activity-header {
  border-bottom: 1px solid var(--border);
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

.activity-tool.tone-green,
.tone-green {
  color: var(--green);
}

.activity-tool.tone-orange,
.tone-orange {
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
  /* Чипы и раскрытие остаются с плавной прозрачностью, но без сдвига. */
  .activity-chip-enter-from,
  .activity-entry-enter-from {
    transform: none;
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
