<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";

import {
  bypassConfirmTabId,
  cancelBypassConfirm,
  confirmBypassMode,
  tabs,
} from "../../lib/modules/session-manager";

const tab = computed(
  () => tabs.find((candidate) => candidate.id === bypassConfirmTabId.value) ?? null,
);

/** Esc закрывает диалог раньше общей обработки клавиш приложения; при
 *  закрытом диалоге событие не трогаем, иначе Esc глохнет во всем окне. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !bypassConfirmTabId.value) return;
  event.preventDefault();
  event.stopPropagation();
  cancelBypassConfirm();
}

onMounted(() => window.addEventListener("keydown", onKeydown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown, true));
</script>

<template>
  <div v-if="bypassConfirmTabId" class="backdrop" @click="cancelBypassConfirm">
    <div class="dialog" role="alertdialog" aria-label="Режим без подтверждений" @click.stop>
      <p class="title">Включить режим без подтверждений?</p>
      <p v-if="tab" class="session-title">{{ tab.title }}</p>
      <p class="hint">
        Claude сможет выполнять команды и менять файлы без запросов разрешений. Для этой
        сессии процесс будет перезапущен с флагом --allow-dangerously-skip-permissions;
        диалог сохранится в истории.
      </p>
      <div class="actions">
        <button class="cancel" @click="cancelBypassConfirm">Отмена</button>
        <button class="confirm" @click="confirmBypassMode">Включить</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.dialog {
  width: 420px;
  max-width: calc(100vw - 40px);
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
  margin: 0 0 14px;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.5;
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

.confirm:hover {
  background: var(--danger);
  color: var(--bg);
}
</style>
