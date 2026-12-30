<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import { useDirectoryBrowser } from "../../lib/composables/useDirectoryBrowser";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ initialPath?: string }>();
const emit = defineEmits<{ select: [path: string]; close: [] }>();

const { listing, loading, error, open, openHome, up } = useDirectoryBrowser();
const pickerElement = ref<HTMLElement | null>(null);
useFocusTrap(pickerElement);

// Диалог - верхний оверлей: Esc закрывает его раньше поповера под ним.
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(() => emit("close"));
  void open(props.initialPath?.trim() || undefined);
});
onBeforeUnmount(() => disposeOverlay?.());
</script>

<template>
  <div class="picker-backdrop" @click.self="emit('close')">
    <div ref="pickerElement" class="picker" role="dialog" aria-modal="true" aria-label="Выбор рабочей папки">
      <header class="picker-header">
        <span class="picker-path" v-tooltip="listing?.path">{{ listing?.path ?? "..." }}</span>
        <button
          class="picker-icon"
          v-tooltip="'На уровень вверх'"
          :disabled="!listing?.parent || loading"
          @click="up"
        >
          <Icon name="chevron" :size="14" :rotate="-90" />
        </button>
      </header>
      <div class="picker-list">
        <p v-if="error" class="picker-message picker-error">{{ error }}</p>
        <p v-else-if="loading && !listing" class="picker-message">Загрузка...</p>
        <p
          v-else-if="listing && listing.directories.length === 0"
          class="picker-message"
        >
          Подкаталогов нет
        </p>
        <button
          v-for="entry in listing?.directories ?? []"
          :key="entry.path"
          class="picker-entry"
          @click="open(entry.path)"
        >
          <Icon class="row-icon" name="folderOpen" :size="14" />
          <span class="picker-name">{{ entry.name }}</span>
        </button>
      </div>
      <footer class="picker-actions">
        <button class="picker-secondary" @click="openHome()">Домашняя папка</button>
        <span class="picker-spacer" />
        <button class="picker-secondary" @click="emit('close')">Отмена</button>
        <button
          class="picker-select"
          :disabled="!listing"
          @click="listing && emit('select', listing.path)"
        >
          Выбрать папку
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.picker-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: var(--backdrop);
}

.picker {
  display: flex;
  flex-direction: column;
  width: min(480px, 100%);
  max-height: min(560px, 100%);
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
  overflow: hidden;
}

.picker-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}

.picker-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--text-dim);
}

.picker-icon {
  display: inline-flex;
  align-items: center;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text-dim);
}

.picker-icon:disabled {
  opacity: 0.4;
}

.picker-list {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  padding: 6px;
}

.picker-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  font-size: 13px;
  text-align: left;
}

.picker-entry:hover {
  background: var(--hover);
}

.picker-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-message {
  margin: 0;
  padding: 18px 10px;
  font-size: 13px;
  color: var(--text-dim);
  text-align: center;
}

.picker-error {
  color: var(--danger);
}

.picker-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--border);
}

.picker-spacer {
  flex: 1;
}

.picker-secondary,
.picker-select {
  padding: 7px 12px;
  border-radius: 7px;
  font-size: 13px;
  white-space: nowrap;
}

.picker-secondary {
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-dim);
}

.picker-select {
  border: 1px solid var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.picker-select:disabled {
  opacity: 0.5;
}

@media (max-width: 720px) {
  /* На телефоне выбор папки поднимается шторкой снизу. */
  .picker-backdrop {
    align-items: flex-end;
    padding: 0;
  }

  .picker {
    width: 100%;
    max-height: 84%;
    border-radius: 18px 18px 0 0;
    padding-bottom: env(safe-area-inset-bottom);
  }

  .picker-header {
    padding: 12px;
  }

  .picker-path {
    font-size: 13px;
  }

  .picker-icon {
    justify-content: center;
    width: 42px;
    height: 42px;
  }

  .picker-icon svg {
    width: 16px;
    height: 16px;
  }

  .picker-list {
    padding: 6px 8px;
  }

  .picker-entry {
    min-height: 46px;
    gap: 10px;
    padding: 11px 10px;
    font-size: 15px;
  }

  .picker-entry svg {
    width: 16px;
    height: 16px;
  }

  .picker-actions {
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
  }

  .picker-spacer {
    display: none;
  }

  .picker-select {
    margin-left: auto;
  }

  .picker-secondary,
  .picker-select {
    min-height: 44px;
    padding: 10px 12px;
    font-size: 14px;
  }
}
</style>
