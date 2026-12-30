<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

import type { DiffLine } from "../../lib/modules/diff";
import type { GitChangedFile } from "../../lib/modules/session-git";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import DiffView from "./DiffView.vue";

/** Diff выбранного файла внутри поповера: шапка с путем, статистикой,
 *  крупным просмотром и отменой правок, тело DiffView и состояния загрузки. */
const props = defineProps<{
  change: GitChangedFile;
  lines: DiffLine[];
  stats: { added: number; removed: number };
  loading: boolean;
  error: string | null;
  canOpenInEditor: boolean;
  /** Идет ход или уже откатываем: отмена правок файла недоступна. */
  discardBlocked?: boolean;
  discarding?: boolean;
}>();
const emit = defineEmits<{ back: []; expand: []; openEditor: []; discard: [] }>();

const backButton = ref<HTMLButtonElement | null>(null);
const confirmDiscard = ref(false);
onMounted(() => {
  backButton.value?.focus();
});
watch(
  () => props.change.path,
  () => {
    confirmDiscard.value = false;
  },
);

const discardLabel = computed(() => {
  if (props.discarding) return "Откатываю...";
  if (confirmDiscard.value) return props.change.untracked ? "Точно удалить?" : "Точно отменить?";
  return props.change.untracked ? "Удалить файл" : "Отменить правки";
});
const discardTitle = computed(() => {
  if (props.discardBlocked) return "Идет ход: дождитесь его конца";
  if (props.change.untracked) return "Удалить новый файл из рабочей папки";
  return "Вернуть файл к состоянию последнего коммита (git restore)";
});

function requestDiscard(): void {
  if (props.discardBlocked || props.discarding) return;
  if (!confirmDiscard.value) {
    confirmDiscard.value = true;
    return;
  }
  confirmDiscard.value = false;
  emit("discard");
}
</script>

<template>
  <div class="git-pop-diff-head">
    <button
      ref="backButton"
      class="git-pop-back"
      type="button"
      v-tooltip="'Назад к списку файлов'"
      @click="emit('back')"
    >
      <Icon name="chevron" :size="12" :rotate="180" />
      <span>Назад</span>
    </button>
    <span class="git-pop-diff-path" v-tooltip="props.change.path">
      {{ props.change.path }}
    </span>
    <span v-if="!props.loading && !props.error" class="git-pop-diff-stat">
      <span class="git-diff-add">+{{ props.stats.added }}</span>
      <span class="git-diff-del">-{{ props.stats.removed }}</span>
    </span>
    <button
      v-if="!props.loading && !props.error && props.lines.length > 0"
      class="git-pop-expand"
      type="button"
      v-tooltip="'Открыть diff крупно'"
      aria-label="Открыть diff крупно"
      @click="emit('expand')"
    >
      <Icon class="row-icon" name="expand" :size="12" />
      <span class="git-pop-expand-label">Развернуть</span>
    </button>
    <button
      v-if="!props.loading && !props.error"
      class="git-pop-discard"
      :class="{ confirm: confirmDiscard }"
      type="button"
      :disabled="props.discardBlocked || props.discarding"
      v-tooltip="discardTitle"
      @click="requestDiscard"
    >
      {{ discardLabel }}
    </button>
  </div>
  <div class="git-pop-diff">
    <p v-if="props.loading" class="git-pop-diff-state">Загружаю diff...</p>
    <p v-else-if="props.error" class="git-pop-diff-state error" role="alert">
      {{ props.error }}
    </p>
    <p v-else-if="props.lines.length === 0" class="git-pop-diff-state">
      Изменений в diff нет
    </p>
    <DiffView
      v-else
      :lines="props.lines"
      :file-path="props.change.path"
      hide-path
      :can-open-in-editor="props.canOpenInEditor"
      @open-editor="emit('openEditor')"
    />
  </div>
</template>

<style scoped>
.git-pop-diff-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.git-pop-back {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  height: 24px;
  padding: 0 7px 0 4px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-pop-back:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.git-pop-back:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-pop-expand {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  height: 24px;
  padding: 0 7px;
  border: 1px solid transparent;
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

.git-pop-expand:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.git-pop-expand:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-pop-discard {
  flex-shrink: 0;
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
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

.git-pop-discard:hover:not(:disabled),
.git-pop-discard.confirm {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

.git-pop-discard:disabled {
  opacity: 0.45;
}

.git-pop-discard:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

@media (max-width: 720px) {
  .git-pop-discard {
    height: 42px;
    padding: 0 10px;
    font-size: 13px;
  }
}

.git-pop-diff-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.git-pop-diff-stat {
  display: inline-flex;
  flex-shrink: 0;
  gap: 5px;
  font-family: var(--mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.git-diff-add {
  color: var(--green);
}

.git-diff-del {
  color: var(--danger);
}

.git-pop-diff {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.git-pop-diff-state {
  margin: 0;
  padding: 10px 12px;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.git-pop-diff-state.error {
  color: var(--danger);
}

.git-pop-diff :deep(.diff-lines) {
  max-height: min(calc(var(--viewport-h, 100vh) * 46 / 100), 340px);
}

@media (max-width: 720px) {
  .git-pop-back {
    height: 42px;
    padding: 8px 10px 8px 6px;
    font-size: 13px;
    border-radius: 8px;
  }

  .git-pop-expand {
    justify-content: center;
    min-width: 42px;
    height: 42px;
    padding: 8px;
    font-size: 13px;
    border-radius: 8px;
  }

  .git-pop-expand-label {
    display: none;
  }

  .git-pop-diff-state {
    padding: 12px;
    font-size: 13px;
  }

  .git-pop-diff-path {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-pop-back,
  .git-pop-expand {
    transition: none;
  }
}
</style>
