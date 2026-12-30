<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { removeSession } from "../../lib/modules/session-manager";
import type { SessionMeta } from "../../lib/types";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";

const props = defineProps<{ session: SessionMeta }>();
const emit = defineEmits<{ close: [] }>();

// Диалог - верхний оверлей: Esc закрывает его, даже когда фокус в сайдбаре.
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(() => emit("close"));
});
onBeforeUnmount(() => disposeOverlay?.());

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".cancel" });

const deleting = ref(false);
const errorMessage = ref<string | null>(null);

async function confirm(): Promise<void> {
  deleting.value = true;
  errorMessage.value = null;
  try {
    await removeSession(props.session.id);
    emit("close");
  } catch (error) {
    errorMessage.value = describeError(error);
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div class="backdrop" @click="emit('close')">
    <div ref="dialogElement" class="dialog" role="dialog" aria-modal="true" aria-label="Удалить сессию с диска" @click.stop>
      <p class="title">Удалить сессию с диска?</p>
      <p class="session-title">{{ session.title }}</p>
      <p class="hint">Транскрипт будет удален без возможности восстановления.</p>
      <p v-if="errorMessage" class="error">{{ errorMessage }}</p>
      <div class="actions">
        <button class="cancel" :disabled="deleting" @click="emit('close')">Отмена</button>
        <button class="confirm" :disabled="deleting" @click="confirm">
          {{ deleting ? "Удаление..." : "Удалить" }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  background: var(--backdrop);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}

.dialog {
  width: 380px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.title {
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.session-title {
  margin: 0 0 6px;
  color: var(--text-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  margin: 0 0 12px;
  color: var(--text-faint);
  font-size: 12px;
}

.error {
  margin: 0 0 12px;
  color: var(--danger);
  font-size: 12px;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.cancel {
  padding: 7px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
}

.confirm {
  padding: 7px 14px;
  background: var(--danger-soft);
  border: 1px solid var(--danger);
  border-radius: 6px;
  color: var(--danger);
}

.confirm:disabled,
.cancel:disabled {
  opacity: 0.5;
  cursor: default;
}

@media (max-width: 720px) {
  .dialog {
    width: 100%;
    max-width: calc(var(--viewport-w, 100vw) - 24px);
    padding: 16px;
  }

  .hint {
    font-size: 13px;
  }

  .actions {
    gap: 10px;
  }

  .cancel,
  .confirm {
    flex: 1;
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
    border-radius: 10px;
  }
}
</style>
