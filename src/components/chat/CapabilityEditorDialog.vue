<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import {
  readCapabilityFile,
  writeCapabilityFile,
  type CapabilityEntry,
} from "../../lib/api/capabilities";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Редактор файла возможности (B9): markdown команды, скилла или подагента.
 *  Путь проверяет бэкенд: править можно только файлы в каталогах .claude. */
const props = defineProps<{ cwd: string; kind: string; entry: CapabilityEntry }>();
const emit = defineEmits<{ close: []; saved: [] }>();

const content = ref("");
const loading = ref(true);
const saving = ref(false);
const error = ref<string | null>(null);
const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".cap-editor-text" });

let disposed = false;
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(() => emit("close"));
  void load();
});
onBeforeUnmount(() => {
  disposed = true;
  disposeOverlay?.();
});

const title = computed(() => {
  const name = props.entry.name.startsWith("/") ? props.entry.name : `/${props.entry.name}`;
  return props.kind === "Команда" ? `${props.kind} ${name}` : `${props.kind} ${props.entry.name}`;
});

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    content.value = await readCapabilityFile(props.cwd, props.entry.path);
  } catch (caught) {
    if (!disposed) error.value = describeError(caught);
  } finally {
    if (!disposed) loading.value = false;
  }
}

async function save(): Promise<void> {
  if (saving.value || loading.value) return;
  saving.value = true;
  error.value = null;
  try {
    await writeCapabilityFile(props.cwd, props.entry.path, content.value);
    if (!disposed) emit("saved");
  } catch (caught) {
    if (!disposed) error.value = describeError(caught);
  } finally {
    if (!disposed) saving.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="cap-editor-backdrop" @click="emit('close')">
      <div
        ref="dialogElement"
        class="cap-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cap-editor-title"
        @click.stop
      >
        <header class="cap-editor-header">
          <div class="cap-editor-heading">
            <h3 id="cap-editor-title" class="cap-editor-title">{{ title }}</h3>
            <p class="cap-editor-path">{{ entry.path }}</p>
          </div>
          <button
            class="cap-editor-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="emit('close')"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <p v-if="loading" class="cap-editor-muted" role="status">Читаю файл…</p>
        <textarea
          v-else
          v-model="content"
          class="cap-editor-text"
          rows="14"
          spellcheck="false"
          aria-label="Текст файла возможности"
          :disabled="saving"
          v-tooltip="saving ? 'Сохраняю файл: дождитесь конца' : null"
        />
        <p v-if="error" class="cap-editor-error" role="alert">{{ error }}</p>
        <div class="cap-editor-actions">
          <button
            class="cap-editor-button"
            type="button"
            :disabled="saving"
            v-tooltip="saving ? 'Сохраняю файл: дождитесь конца' : 'Закрыть без сохранения'"
            @click="emit('close')"
          >
            Отмена
          </button>
          <button
            class="cap-editor-button primary"
            type="button"
            :disabled="loading || saving"
            v-tooltip="loading ? 'Файл еще читается...' : saving ? 'Сохраняю файл...' : 'Сохранить изменения'"
            @click="save"
          >
            {{ saving ? "Сохраняю…" : "Сохранить" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.cap-editor-backdrop {
  position: fixed;
  inset: 0;
  z-index: 94;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.cap-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 640px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.cap-editor-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.cap-editor-heading {
  min-width: 0;
}

.cap-editor-title {
  margin: 0;
  color: var(--text);
  font-size: 16px;
  font-weight: 700;
}

.cap-editor-path {
  margin: 3px 0 0;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
  word-break: break-all;
}

.cap-editor-close {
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

.cap-editor-close:hover {
  color: var(--text);
  background: var(--hover);
}

.cap-editor-muted {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.cap-editor-text {
  width: 100%;
  box-sizing: border-box;
  min-height: 220px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.cap-editor-text:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.cap-editor-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.cap-editor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.cap-editor-button {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.cap-editor-button:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.cap-editor-button.primary {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.cap-editor-button.primary:hover:not(:disabled) {
  filter: brightness(1.08);
}

.cap-editor-button:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .cap-editor-backdrop {
    align-items: flex-end;
  }

  .cap-editor {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .cap-editor-title {
    font-size: 17px;
  }

  .cap-editor-close {
    width: 42px;
    height: 42px;
  }

  .cap-editor-text {
    font-size: 16px;
  }

  .cap-editor-button {
    flex: 1;
    min-height: 42px;
    padding: 8px 12px;
    font-size: 14px;
  }
}
</style>
