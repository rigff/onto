<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import {
  closeProjectMemoryDialog,
  projectMemoryDialogTarget,
} from "../../lib/modules/project-memory";
import { tabs } from "../../lib/modules/session-manager";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import ProjectMemoryEditor from "./ProjectMemoryEditor.vue";

/** Модальный экран памяти проекта: CLAUDE.md/AGENTS.md и выжимка из сессии. */
const target = computed(() => projectMemoryDialogTarget.value);
const dialogElement = ref<HTMLElement | null>(null);
// Компонент смонтирован постоянно, сам диалог появляется по target: трап
// включаем только пока он показан.
useFocusTrap(dialogElement, {
  initialSelector: ".memory-close",
  active: computed(() => target.value !== null),
});
let disposeOverlay: (() => void) | null = null;
// Компонент смонтирован постоянно, а диалог открывается по target: слой
// регистрируем только пока он показан, иначе фантомный слой перехватывает
// Esc, Ctrl+P и Ctrl+K даже при закрытом диалоге.
watch(
  () => target.value !== null,
  (shown) => {
    disposeOverlay?.();
    disposeOverlay = null;
    if (shown) disposeOverlay = registerOverlay(requestClose);
  },
  { immediate: true },
);
onBeforeUnmount(() => disposeOverlay?.());

const sessionTab = computed(() => {
  const tabId = target.value?.tabId;
  return tabId ? tabs.find((tab) => tab.id === tabId) ?? null : null;
});

const editorRef = ref<InstanceType<typeof ProjectMemoryEditor> | null>(null);
const confirmClose = ref(false);
watch(target, () => {
  confirmClose.value = false;
});

function requestClose(): void {
  // Закрытие затирает черновики редактора: спрашиваем, если есть несохраненное.
  if (!confirmClose.value && editorRef.value?.hasUnsaved()) {
    confirmClose.value = true;
    return;
  }
  confirmClose.value = false;
  closeProjectMemoryDialog();
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div v-if="target" class="memory-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="memory-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="memory-dialog-title"
        @click.stop
      >
        <header class="memory-header">
          <div class="memory-heading">
            <h2 id="memory-dialog-title" class="memory-title">Память проекта</h2>
            <p class="memory-subtitle" v-tooltip="target.cwd">{{ target.cwd }}</p>
            <p v-if="confirmClose" class="memory-confirm" role="alert">
              Есть несохраненные правки.
              <button class="memory-confirm-close" type="button" @click="confirmClose = false; closeProjectMemoryDialog()">
                Закрыть без сохранения
              </button>
              <button class="memory-confirm-stay" type="button" @click="confirmClose = false">
                Остаться
              </button>
            </p>
          </div>
          <button
            class="memory-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <ProjectMemoryEditor ref="editorRef" :cwd="target.cwd" :tab="sessionTab" />
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.memory-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.memory-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 720px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.memory-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.memory-heading {
  min-width: 0;
}

.memory-title {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.memory-subtitle {
  margin: 4px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 12px;
}

.memory-confirm {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 6px 0 0;
  color: var(--warning);
  font-size: 12px;
}

.memory-confirm button {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.memory-confirm button:hover {
  color: var(--text);
  background: var(--hover);
}

.memory-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
}

.memory-close:hover {
  color: var(--text);
  background: var(--hover);
}

@media (max-width: 720px) {
  .memory-backdrop {
    align-items: flex-end;
  }

  .memory-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .memory-title {
    font-size: 18px;
  }

  .memory-close {
    width: 42px;
    height: 42px;
  }
}
</style>
