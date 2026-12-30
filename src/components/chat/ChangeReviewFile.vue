<script setup lang="ts">
import { computed } from "vue";

import type { ChangedFile } from "../../lib/api/checkpoints";
import { changedFileKindLabel } from "../../lib/modules/change-review";
import { parseUnifiedDiff } from "../../lib/modules/diff";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import DiffView from "./DiffView.vue";

/** Файл в ревью изменений: шапка с видом и +/-, раскрываемый diff и
 *  откат файла к снимку с подтверждением вторым нажатием (состояние
 *  подтверждения ведет диалог, чтобы оно было одно на список). */
const props = defineProps<{
  file: ChangedFile;
  expanded: boolean;
  reverting: boolean;
  confirming: boolean;
  reverted: boolean;
  /** Идет ход: откат файла сейчас запрещен. */
  busy: boolean;
}>();
const emit = defineEmits<{ toggle: []; revert: [] }>();

const lines = computed(() => (props.expanded ? parseUnifiedDiff(props.file.diff) : []));

const revertLabel = computed(() => {
  if (props.reverted) return "Возвращен к снимку";
  if (props.reverting) return "Откатываю…";
  if (props.confirming) return "Точно откатить?";
  return "Откатить файл";
});
const revertHint = computed(() => {
  if (props.reverted) return "Файл уже возвращен к состоянию снимка";
  if (props.busy) return "Идет ход: дождитесь его конца";
  if (props.confirming) return "Нажмите еще раз, чтобы вернуть файл к состоянию снимка";
  return "Вернуть только этот файл к состоянию снимка";
});

function onRevertClick(): void {
  if (props.reverting || props.reverted || props.busy) return;
  emit("revert");
}
</script>

<template>
  <article class="review-file" :class="{ expanded }">
    <div class="review-file-head">
      <button
        class="review-file-toggle"
        type="button"
        :aria-expanded="expanded"
        @click="emit('toggle')"
      >
        <Icon class="row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
        <span class="review-file-path" v-tooltip="file.path">{{ file.path }}</span>
        <span class="review-file-kind" :class="`change-kind-${file.kind}`">
          {{ changedFileKindLabel(file.kind) }}
        </span>
        <span class="review-file-stat">
          <span class="review-add">+{{ file.added }}</span>
          <span class="review-del">-{{ file.removed }}</span>
        </span>
      </button>
      <button
        class="review-file-revert"
        :class="{ confirm: confirming, reverted }"
        type="button"
        :disabled="reverting || reverted || busy"
        :aria-label="reverted ? `Файл возвращен к снимку: ${file.path}` : `Откатить файл: ${file.path}`"
        v-tooltip="revertHint"
        @click="onRevertClick"
      >
        {{ revertLabel }}
      </button>
    </div>
    <div v-if="expanded" class="review-file-body">
      <DiffView v-if="lines.length > 0" :lines="lines" :file-path="file.path" hide-path />
      <p v-else class="review-file-empty">
        Построчных изменений в diff нет: бинарный файл или правка без строк.
      </p>
    </div>
  </article>
</template>

<style scoped>
.review-file {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.review-file-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 4px 4px;
}

.review-file-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 4px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  text-align: left;
}

.review-file-toggle:hover {
  background: var(--hover);
}

.review-file-toggle:focus-visible,
.review-file-revert:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.review-file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.review-file-kind {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 500;
}

.review-file-stat {
  display: inline-flex;
  gap: 5px;
  flex-shrink: 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.review-add {
  color: var(--green);
}

.review-del {
  color: var(--danger);
}

.review-file-revert {
  flex-shrink: 0;
  padding: 3px 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.review-file-revert:hover:not(:disabled) {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

.review-file-revert.confirm {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

.review-file-revert:disabled {
  opacity: 0.55;
}

.review-file-revert.reverted,
.review-file-revert.reverted:disabled {
  opacity: 1;
  color: var(--green);
  border-color: var(--green);
  background: var(--green-soft);
}

.review-file-body {
  border-top: 1px solid var(--border);
  max-height: 320px;
  overflow: auto;
}

.review-file-empty {
  margin: 0;
  padding: 8px 12px;
  color: var(--text-faint);
  font-size: 12px;
}

@media (max-width: 720px) {
  .review-file-head {
    flex-wrap: wrap;
  }

  .review-file-toggle {
    min-height: 42px;
  }

  .review-file-revert {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .review-file-path {
    font-size: 13px;
  }
}
</style>
