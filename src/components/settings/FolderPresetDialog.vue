<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { closeFolderPresetDialog, folderPresetDialogCwd } from "../../lib/modules/folder-presets";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import Icon from "../ui/Icon.vue";
import FolderPresetEditor from "./FolderPresetEditor.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

/** Модальный редактор пресета папки: открывается из сайдбара (кнопка папки)
 *  и из поповера новой сессии; правки сохраняются сразу. */
const emit = defineEmits<{ close: [] }>();
const dialogElement = ref<HTMLElement | null>(null);
const cwd = computed(() => folderPresetDialogCwd.value ?? "");

useFocusTrap(dialogElement, { initialSelector: ".preset-dialog-close" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
});
onBeforeUnmount(() => disposeOverlay?.());

function requestClose(): void {
  emit("close");
  closeFolderPresetDialog();
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="preset-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="preset-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-dialog-title"
        @click.stop
      >
        <header class="preset-dialog-header">
          <div class="preset-dialog-heading">
            <h2 id="preset-dialog-title" class="preset-dialog-title">Пресет папки</h2>
            <p class="preset-dialog-path" v-tooltip="cwd">{{ cwd }}</p>
          </div>
          <button
            class="preset-dialog-close"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <div class="preset-dialog-body">
          <FolderPresetEditor v-if="cwd" :cwd="cwd" />
        </div>
        <footer class="preset-dialog-foot">
          <button class="preset-dialog-done" @click="requestClose">Готово</button>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.preset-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.preset-dialog {
  display: flex;
  flex-direction: column;
  width: 540px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow: hidden;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.preset-dialog-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
  padding: 14px 18px 10px;
  border-bottom: 1px solid var(--border);
}

.preset-dialog-heading {
  min-width: 0;
}

.preset-dialog-title {
  margin: 0;
  color: var(--text);
  font-size: 18px;
  font-weight: 600;
}

.preset-dialog-path {
  margin: 4px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 11px;
}

.preset-dialog-close {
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
  transition:
    color 0.12s ease,
    background-color 0.12s ease;
}

.preset-dialog-close:hover {
  color: var(--text);
  background: var(--hover);
}

.preset-dialog-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 18px 14px;
}

.preset-dialog-foot {
  display: flex;
  justify-content: flex-end;
  flex-shrink: 0;
  padding: 10px 18px 14px;
  border-top: 1px solid var(--border);
}

.preset-dialog-done {
  padding: 7px 16px;
  border: 1px solid var(--accent-fill);
  border-radius: 6px;
  background: var(--accent-fill);
  color: var(--on-accent);
}

.preset-dialog-done:hover {
  filter: brightness(1.08);
}

@media (max-width: 720px) {
  .preset-backdrop {
    align-items: flex-end;
  }

  .preset-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    border-radius: 16px 16px 0 0;
  }

  .preset-dialog-header {
    padding: 12px 14px 10px;
  }

  .preset-dialog-body {
    padding: 12px 14px 14px;
  }

  .preset-dialog-close {
    width: 42px;
    height: 42px;
  }

  .preset-dialog-foot {
    padding: 10px 14px calc(12px + env(safe-area-inset-bottom));
  }

  .preset-dialog-done {
    flex: 1;
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .preset-dialog-close {
    transition: none;
  }
}
</style>
