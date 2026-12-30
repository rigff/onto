<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from "vue";

import { useStickyHeader } from "../../lib/composables/useStickyHeader";
import { isTauri } from "../../lib/api/transport";
import { errorsLabel, stepsLabel, summarizeActivity } from "../../lib/modules/activity-summary";
import { isChatExpanded, rememberChatExpanded } from "../../lib/modules/chat-expanded";
import { openFileInEditor } from "../../lib/modules/editor-links";
import { useSessionCwd } from "../../lib/modules/session-context";
import { formatDuration } from "../../lib/modules/timestamps";
import { describeToolCall, displayToolName, type ToolView } from "../../lib/modules/tool-format";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import DiffView from "./DiffView.vue";
import ToolResultCard from "./ToolResultCard.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

// Лог подагента ссылается на карточки вызовов - асинхронный импорт рвет цикл.
const SubagentLog = defineAsyncComponent(() => import("./SubagentLog.vue"));

const props = defineProps<{ message: DisplayMessage; result?: DisplayMessage }>();

const expanded = ref(isChatExpanded(props.message.id));
const { bindHeader, headerStyle, revealHeaderAfterCollapse } = useStickyHeader();
// Пока инструмент стримится, ввод еще не разобран: не подсовываем "null"
// в тело и title, а показываем ожидание разбора.
const pending = computed(() => props.message.input === undefined);
const view = computed<ToolView>(() =>
  pending.value
    ? { summary: "читает ввод…" }
    : describeToolCall(props.message.toolName ?? "tool", props.message.input),
);
const diffView = computed(() => (view.value.detail?.kind === "diff" ? view.value.detail : null));
const textView = computed(() =>
  view.value.detail && view.value.detail.kind !== "diff" ? view.value.detail.text : null,
);
const hasInputDetail = computed(
  () => diffView.value !== null || textView.value !== null || pending.value,
);
const running = computed(() => !pending.value && props.message.durationMs === undefined);
const failed = computed(() => props.result?.isError === true);

/** Открытие файла в редакторе доступно только в окне приложения. */
const canOpenEditor = isTauri();
const sessionCwd = useSessionCwd();

/** Строка для «В редакторе»: начало сниппета cat -n из результата правки. */
const diffStartLine = computed(() => {
  if (!diffView.value) return undefined;
  const match = /^[ \t]*(\d+)[\t→]/m.exec(props.result?.text ?? "");
  if (match?.[1]) {
    const line = Number(match[1]);
    if (Number.isFinite(line) && line > 0) return line;
  }
  return props.message.toolName === "Write" ? 1 : undefined;
});

function openDiffInEditor(): void {
  const filePath = diffView.value?.filePath;
  if (!filePath) return;
  const isAbsolute = /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith("/");
  if (!isAbsolute && !sessionCwd?.value) return;
  const base = (sessionCwd?.value ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const absolute = isAbsolute
    ? filePath
    : `${base}/${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
  void openFileInEditor(absolute, diffStartLine.value).catch((error: unknown) => {
    console.error("[onto] Не удалось открыть файл в редакторе:", error);
  });
}

function toggle(): void {
  const collapsing = expanded.value;
  expanded.value = !expanded.value;
  rememberChatExpanded(props.message.id, expanded.value);
  if (collapsing) void revealHeaderAfterCollapse();
}

/** Цвет инструмента по семейству: как подсветка в терминале. */
function toolTone(name: string | undefined): string {
  if (!name) return "";
  if (name === "Bash") return "tone-green";
  if (["Edit", "Write", "NotebookEdit"].includes(name)) return "tone-orange";
  return "";
}

/** Подсказка с цветными +N/-N: плюсы зеленые, минусы красные, остальное серое. */
const hintParts = computed<Array<{ text: string; cls: string }>>(() => {
  const hint = view.value.hint ?? "";
  const parts: Array<{ text: string; cls: string }> = [];
  const pattern = /(\+\d+)|(-\d+)|([^+-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(hint)) !== null) {
    const text = match[0];
    const cls = match[1] ? "hint-add" : match[2] ? "hint-del" : "hint-note";
    parts.push({ text, cls });
  }
  return parts;
});

/** Плашка подагента в шапке: шаги и ошибки из его лога. */
const subagentBadge = computed(() => {
  const run = props.message.subagent;
  if (!run) return null;
  const stats = summarizeActivity(run.log.messages);
  const parts: string[] = [];
  if (stats.actionCount > 0) parts.push(stepsLabel(stats.actionCount));
  if (stats.errorCount > 0) parts.push(errorsLabel(stats.errorCount));
  if (run.status === "running") parts.push("идет…");
  const text = parts.length > 0 ? parts.join(" · ") : run.status === "running" ? "запущен…" : "без шагов";
  return { text, running: run.status === "running" };
});
</script>

<template>
  <div class="tool-use" :class="{ error: failed, expanded }">
    <button
      :ref="bindHeader"
      class="tool-header"
      :style="headerStyle"
      v-tooltip="pending ? 'Ввод ещё не разобран' : (view.title ?? view.summary)"
      :aria-expanded="expanded"
      @click="toggle"
    >
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="tool-name" :class="toolTone(message.toolName)">{{ displayToolName(message.toolName ?? "") }}</span>
      <span class="tool-summary">({{ view.summary }})</span>
      <span v-if="failed" class="tool-error-mark">ошибка</span>
      <span v-if="subagentBadge" class="subagent-badge" :class="{ running: subagentBadge.running }">
        {{ subagentBadge.text }}
      </span>
      <span v-if="view.hint" class="tool-hint">
        <span v-for="(part, index) in hintParts" :key="index" :class="part.cls">{{ part.text }}</span>
      </span>
      <span v-if="running" class="tool-running">выполняется…</span>
      <span v-else-if="message.durationMs !== undefined" class="tool-duration">
        {{ formatDuration(message.durationMs) }}
      </span>
    </button>
    <Transition name="fold">
      <div v-if="expanded" class="tool-body fold">
        <div class="fold-inner">
          <!-- Результат вложен прямо под своим вызовом: видно, к какому Read он относится. -->
          <div
            v-if="hasInputDetail"
            class="tool-detail"
            :class="{ divided: result || message.subagent }"
          >
            <DiffView
              v-if="diffView"
              :lines="diffView.lines"
              :file-path="diffView.filePath"
              :can-open-in-editor="canOpenEditor"
              hide-path
              @open-editor="openDiffInEditor"
            />
            <pre v-else-if="textView !== null" class="tool-text">{{ textView }}</pre>
            <pre v-else-if="pending" class="tool-text">{{ message.inputPartial }}</pre>
          </div>
          <SubagentLog v-if="message.subagent" :run="message.subagent" />
          <ToolResultCard v-if="result" :message="result" nested />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.tool-use {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  /* clip обрезает скругленные углы, но, в отличие от hidden, не делает
     карточку скролл-контейнером: иначе липкая шапка не прилипала бы к ленте. */
  overflow: clip;
}

.tool-use.error {
  border-color: var(--danger);
}

.tool-header {
  position: sticky;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 7px 12px;
  /* Непрозрачный фон: под прилипшей шапкой проезжает тело карточки. */
  background: var(--surface);
  border: none;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 13px;
  text-align: left;
  overflow: hidden;
}

/* Линия между шапкой и телом остается на шапке, чтобы не уезжать с телом. */
.tool-use.expanded > .tool-header {
  border-bottom: 1px solid var(--border);
}

.tool-header:hover {
  background: var(--hover);
}

.tool-header:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent);
}

.chevron {
  color: var(--text-faint);
  flex-shrink: 0;
}

.tool-name {
  color: var(--text);
  flex-shrink: 0;
}

.tool-name.tone-green {
  color: var(--green);
}

.tool-name.tone-orange {
  color: var(--orange);
}

.tool-summary {
  color: var(--text-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-error-mark {
  flex-shrink: 0;
  color: var(--danger);
  font-family: var(--font);
  font-size: 12px;
  font-weight: 600;
}

.subagent-badge {
  flex-shrink: 0;
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-family: var(--font);
  font-size: 11px;
  line-height: 1.5;
  white-space: nowrap;
}

.subagent-badge.running {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.tool-hint {
  margin-left: auto;
  padding-left: 12px;
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
}

.tool-hint .hint-add {
  color: var(--green);
  font-weight: 600;
}

.tool-hint + .tool-duration,
.tool-hint + .tool-running,
.subagent-badge + .tool-hint,
.subagent-badge + .tool-running,
.subagent-badge + .tool-duration {
  padding-left: 12px;
}

/* Без подсказки длительность сама прижимается к правому краю. */
.tool-summary + .tool-duration,
.tool-summary + .tool-running,
.tool-error-mark + .tool-duration,
.tool-error-mark + .tool-running,
.subagent-badge + .tool-duration,
.subagent-badge + .tool-running {
  margin-left: auto;
}

.tool-duration {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.tool-running {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
  animation: tool-running-pulse 1.4s ease-in-out infinite;
}

@keyframes tool-running-pulse {
  0%,
  100% {
    opacity: 0.45;
  }
  50% {
    opacity: 1;
  }
}

.tool-hint .hint-del {
  color: var(--danger);
  font-weight: 600;
}

.tool-body {
  background: var(--bg);
}

/* Внутренняя обертка сворачивания: содержимое карточки без собственных полей. */
.tool-body .fold-inner {
  display: flex;
  flex-direction: column;
}

/* Ввод инструмента отделен от вложенного результата тонкой линией. */
.tool-detail.divided {
  border-bottom: 1px solid var(--border);
}

/* Путь уже есть в шапке карточки: внутри диффа остается только кнопка редактора. */

/* В узкой колонке подсказка вызова не помещается и только обрезается. */
@container (max-width: 620px) {
  .tool-hint {
    display: none;
  }
}

.tool-text {
  margin: 0;
  padding: 10px 12px;
  color: var(--text-dim);
  font-size: 12px;
  font-family: var(--mono);
  max-height: 360px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (prefers-reduced-motion: reduce) {
  .tool-running {
    animation: none;
    opacity: 0.8;
  }
}

@media (max-width: 720px) {
  .tool-header {
    min-height: 44px;
    padding: 10px 12px;
    font-size: 14px;
  }

  .tool-summary,
  .tool-duration,
  .tool-running {
    font-size: 13px;
  }

  .tool-text {
    font-size: 13px;
  }

  .subagent-badge {
    font-size: 12px;
  }
}
</style>
