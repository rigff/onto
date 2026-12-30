<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import type { DiffLine, DiffStats } from "../../lib/modules/diff";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import DiffView from "./DiffView.vue";

/** Полноразмерный просмотр git diff файла: модальное окно поверх поповера. */
const props = defineProps<{
  filePath: string;
  lines: DiffLine[];
  stats: DiffStats;
  canOpenInEditor?: boolean;
}>();
const emit = defineEmits<{ close: []; openEditor: [] }>();

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".file-diff-close" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
});
onBeforeUnmount(() => disposeOverlay?.());

function requestClose(): void {
  emit("close");
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="file-diff-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="file-diff-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="file-diff-dialog-title"
        @click.stop
      >
        <header class="file-diff-header">
          <div class="file-diff-heading">
            <h2 id="file-diff-dialog-title" class="file-diff-title" v-tooltip="props.filePath">
              {{ props.filePath }}
            </h2>
            <span class="file-diff-stat">
              <span class="file-diff-add">+{{ props.stats.added }}</span>
              <span class="file-diff-del">-{{ props.stats.removed }}</span>
            </span>
          </div>
          <div class="file-diff-actions">
            <button
              v-if="props.canOpenInEditor"
              class="file-diff-editor"
              type="button"
              v-tooltip="'Открыть файл в редакторе'"
              @click="emit('openEditor')"
            >
              <Icon class="row-icon" name="code" :size="13" />
              <span>В редакторе</span>
            </button>
            <button
              class="file-diff-close"
              type="button"
              aria-label="Закрыть"
              v-tooltip="'Закрыть'"
              @click="requestClose"
            >
              <Icon name="x" :size="14" />
            </button>
          </div>
        </header>
        <div class="file-diff-body">
          <DiffView :lines="props.lines" :file-path="props.filePath" hide-path />
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.file-diff-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--backdrop);
}

.file-diff-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(1000px, calc(var(--viewport-w, 100vw) - 48px));
  height: min(calc(var(--viewport-h, 100vh) * 82 / 100), 760px);
  max-height: calc(var(--viewport-h, 100vh) - 48px);
  padding: 14px 16px 16px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
}

.file-diff-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.file-diff-heading {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.file-diff-title {
  margin: 0;
  overflow: hidden;
  color: var(--text);
  font-family: var(--mono);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-diff-stat {
  display: inline-flex;
  gap: 6px;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.file-diff-add {
  color: var(--green);
}

.file-diff-del {
  color: var(--danger);
}

.file-diff-actions {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 6px;
}

.file-diff-editor {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.file-diff-editor:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.file-diff-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  transition:
    color 0.12s ease,
    background-color 0.12s ease;
}

.file-diff-close:hover {
  color: var(--text);
  background: var(--hover);
}

.file-diff-editor:focus-visible,
.file-diff-close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.file-diff-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.file-diff-body :deep(.diff-lines) {
  max-height: none;
  overflow: visible;
}

@media (max-width: 720px) {
  .file-diff-backdrop {
    align-items: flex-end;
    padding: 0;
  }

  .file-diff-dialog {
    width: 100%;
    max-width: 100%;
    height: calc(var(--viewport-h, 100vh) * 84 / 100);
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .file-diff-title {
    font-size: 13px;
  }

  .file-diff-stat {
    font-size: 13px;
  }

  .file-diff-editor {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
    border-radius: 10px;
  }

  .file-diff-close {
    width: 42px;
    height: 42px;
    border-radius: 10px;
  }

  .file-diff-body {
    min-height: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .file-diff-editor,
  .file-diff-close {
    transition: none;
  }
}
</style>
