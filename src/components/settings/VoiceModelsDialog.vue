<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import Icon from "../ui/Icon.vue";
import VoiceModelsBrowser from "./VoiceModelsBrowser.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const emit = defineEmits<{ close: [] }>();
const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".search" });

/** Esc закрывает панель раньше общей обработки клавиш приложения. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  emit("close");
}

onMounted(() => window.addEventListener("keydown", onKeydown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown, true));
</script>

<template>
  <div class="backdrop" @click="emit('close')">
    <div ref="dialogElement" class="dialog" role="dialog" aria-modal="true" aria-label="Голосовые модели" @click.stop>
      <header class="dialog-header">
        <div>
          <h2 class="dialog-title">Голосовые модели</h2>
          <p class="dialog-subtitle">
            Распознавание речи идет локально (tinyasr). Модели скачиваются с Hugging Face.
          </p>
        </div>
        <button class="dialog-close" aria-label="Закрыть" v-tooltip="'Закрыть'" @click="emit('close')">
          <Icon name="x" :size="16" />
        </button>
      </header>
      <VoiceModelsBrowser />
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--backdrop);
}

.dialog {
  display: flex;
  flex-direction: column;
  width: 640px;
  max-width: 100%;
  height: 720px;
  max-height: 100%;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--glass-panel);
  box-shadow: var(--shadow);
  overflow: hidden;
}

.dialog-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 20px 0;
}

.dialog-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text);
}

.dialog-subtitle {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--text-dim);
}

.dialog-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-dim);
}

.dialog-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

@media (max-width: 720px) {
  .backdrop {
    align-items: stretch;
    padding: 0;
  }

  .dialog {
    width: 100%;
    height: 100%;
    max-height: 100%;
    border-radius: 0;
    border: none;
  }

  .dialog-header {
    padding: 16px 14px 0;
  }

  .dialog-title {
    font-size: 18px;
  }

  .dialog-subtitle {
    font-size: 13px;
  }

  .dialog-close {
    width: 42px;
    height: 42px;
  }
}
</style>
