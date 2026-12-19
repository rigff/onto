<script setup lang="ts">
import { computed, ref } from "vue";

import { describeToolCall, displayToolName } from "../../lib/modules/tool-format";
import { formatDuration } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import DiffView from "./DiffView.vue";
import ToolResultCard from "./ToolResultCard.vue";

const props = defineProps<{ message: DisplayMessage; result?: DisplayMessage }>();

const expanded = ref(false);
// Пока инструмент стримится, ввод еще не разобран: показываем сырой частичный JSON.
const pending = computed(() => props.message.input === undefined);
const view = computed(() => describeToolCall(props.message.toolName ?? "tool", props.message.input));
const diffView = computed(() => (view.value.detail?.kind === "diff" ? view.value.detail : null));
const textView = computed(() =>
  view.value.detail && view.value.detail.kind !== "diff" ? view.value.detail.text : null,
);
const hasInputDetail = computed(
  () => diffView.value !== null || textView.value !== null || pending.value,
);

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
</script>

<template>
  <div class="tool-use">
    <button class="tool-header" :title="view.summary" @click="expanded = !expanded">
      <Icon class="chevron row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="tool-name" :class="toolTone(message.toolName)">{{ displayToolName(message.toolName ?? "") }}</span>
      <span class="tool-summary">{{ pending ? "(...)" : `(${view.summary})` }}</span>
      <span v-if="view.hint" class="tool-hint">
        <span v-for="(part, index) in hintParts" :key="index" :class="part.cls">{{ part.text }}</span>
      </span>
      <span v-if="message.durationMs !== undefined" class="tool-duration">
        {{ formatDuration(message.durationMs) }}
      </span>
    </button>
    <div v-if="expanded" class="tool-body">
      <!-- Результат вложен прямо под своим вызовом: видно, к какому Read он относится. -->
      <div v-if="hasInputDetail" class="tool-detail" :class="{ divided: result }">
        <DiffView v-if="diffView" :lines="diffView.lines" :file-path="diffView.filePath" />
        <pre v-else-if="textView !== null" class="tool-text">{{ textView }}</pre>
        <pre v-else-if="pending" class="tool-text">{{ message.inputPartial }}</pre>
      </div>
      <ToolResultCard v-if="result" :message="result" nested />
    </div>
  </div>
</template>

<style scoped>
.tool-use {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}

.tool-header {
  display: flex;
  align-items: center;
  gap: 6px;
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

.tool-header:hover {
  background: var(--surface-high);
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

.tool-hint + .tool-duration {
  padding-left: 12px;
}

/* Без подсказки длительность сама прижимается к правому краю. */
.tool-summary + .tool-duration {
  margin-left: auto;
  padding-left: 12px;
}

.tool-duration {
  color: var(--text-faint);
  font-family: var(--font);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.tool-hint .hint-del {
  color: var(--danger);
  font-weight: 600;
}

.tool-body {
  border-top: 1px solid var(--border);
  background: var(--bg);
}

/* Ввод инструмента отделен от вложенного результата тонкой линией. */
.tool-detail.divided {
  border-bottom: 1px solid var(--border);
}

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
</style>
