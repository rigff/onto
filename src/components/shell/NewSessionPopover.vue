<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { open } from "@tauri-apps/plugin-dialog";

import { isTauri } from "../../lib/api/transport";
import { loadHomeDir } from "../../lib/modules/home-dir";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import {
  createSession,
  LAST_NEW_SESSION_CWD_KEY,
  newSessionDialogOpen,
  recentSessions,
} from "../../lib/modules/session-manager";
import DirectoryPickerDialog from "./DirectoryPickerDialog.vue";

const cwd = ref(localStorage.getItem(LAST_NEW_SESSION_CWD_KEY) ?? "");
/** Диалог выбора папки в браузере: список каталогов отдает сервер. */
const pickerOpen = ref(false);
const inputElement = ref<HTMLInputElement | null>(null);
/** Позиция считается от кнопки «+»: поповер раскрывается под ней, а не у
 *  правого края окна. */
const position = ref<{ top: string; left: string }>({ top: "44px", left: "12px" });

function close(): void {
  newSessionDialogOpen.value = false;
}

function placeNearTrigger(): void {
  const trigger = document.querySelector<HTMLElement>(".tabs-bar .new-tab");
  const rect = trigger?.getBoundingClientRect();
  const width = Math.min(420, window.innerWidth - 24);
  const top = rect ? rect.bottom + 8 : 44;
  const rawLeft = rect ? rect.right - width : window.innerWidth - width - 12;
  const left = Math.min(Math.max(12, rawLeft), Math.max(12, window.innerWidth - width - 12));
  position.value = { top: `${top}px`, left: `${left}px` };
}

// Поповер - верхний оверлей: Esc и клик по фону закрывают его.
let disposeOverlay: (() => void) | null = null;
onMounted(async () => {
  disposeOverlay = registerOverlay(close);
  placeNearTrigger();
  // Без сохраненного каталога подставляем домашний: подходит для обеих ОС.
  if (!cwd.value) cwd.value = await loadHomeDir();
  await nextTick();
  inputElement.value?.focus();
});
onBeforeUnmount(() => disposeOverlay?.());

/** Недавние рабочие каталоги: на телефоне путь с клавиатуры не набрать. */
const recentCwds = computed(() => {
  const unique = new Set<string>();
  for (const session of recentSessions.value) {
    if (session.cwd) unique.add(session.cwd);
    if (unique.size >= 4) break;
  }
  return [...unique];
});

async function pickFolder(): Promise<void> {
  if (!isTauri()) {
    pickerOpen.value = true;
    return;
  }
  const selected = await open({ directory: true, defaultPath: cwd.value || undefined });
  if (typeof selected === "string") {
    cwd.value = selected;
  }
}

function applyPickedPath(path: string): void {
  cwd.value = path;
  pickerOpen.value = false;
}

async function create(): Promise<void> {
  const trimmed = cwd.value.trim();
  if (!trimmed) return;
  await createSession(trimmed);
}
</script>

<template>
  <div class="popover-backdrop" @click="close" />
  <div class="popover" :style="position">
    <p class="popover-title">Новая сессия</p>
    <p class="popover-label">Рабочий каталог Claude Code</p>
    <div class="cwd-row">
      <input
        ref="inputElement"
        v-model="cwd"
        class="cwd-input"
        placeholder="Путь к папке проекта"
        @keydown.enter="create"
      />
      <button class="browse" title="Выбрать папку" @click="pickFolder">Обзор</button>
    </div>
    <div v-if="recentCwds.length > 0" class="recent">
      <button
        v-for="path in recentCwds"
        :key="path"
        class="recent-item"
        :title="path"
        @click="cwd = path"
      >
        {{ path }}
      </button>
    </div>
    <div class="actions">
      <button class="cancel" @click="close">Отмена</button>
      <button class="create" :disabled="!cwd.trim()" @click="create">Создать</button>
    </div>
    <DirectoryPickerDialog
      v-if="pickerOpen"
      :initial-path="cwd"
      @select="applyPickedPath"
      @close="pickerOpen = false"
    />
  </div>
</template>

<style scoped>
.popover-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9;
}

.popover {
  position: fixed;
  width: min(420px, calc(100vw - 24px));
  padding: 14px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  z-index: 10;
}

.popover-title {
  margin: 0 0 8px;
  font-size: 15px;
  color: var(--text);
}

.popover-label {
  margin: 0 0 6px;
  font-size: 12px;
  color: var(--text-faint);
}

.cwd-row {
  display: flex;
  gap: 8px;
}

.cwd-input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  outline: none;
}

.cwd-input:focus {
  border-color: var(--accent);
}

.browse {
  padding: 8px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
}

.recent {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.recent-item {
  max-width: 100%;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-item:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

.cancel {
  padding: 7px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
}

.create {
  padding: 7px 14px;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  border-radius: 6px;
  color: var(--accent);
}

.create:disabled {
  opacity: 0.5;
  cursor: default;
}

@media (max-width: 720px) {
  .popover {
    padding: 16px;
    border-radius: 16px;
  }

  .popover-title {
    margin-bottom: 10px;
    font-size: 17px;
  }

  .popover-label {
    font-size: 13px;
  }

  .cwd-row {
    gap: 6px;
  }

  .cwd-input {
    min-height: 46px;
    padding: 10px 12px;
    font-size: 16px;
  }

  .browse {
    min-height: 46px;
    padding: 10px 14px;
    font-size: 14px;
  }

  .recent {
    gap: 8px;
    margin-top: 12px;
  }

  .recent-item {
    min-height: 34px;
    padding: 7px 12px;
    font-size: 13px;
  }

  .actions {
    gap: 10px;
    margin-top: 14px;
  }

  .cancel,
  .create {
    min-height: 46px;
    padding: 10px 18px;
    font-size: 15px;
    border-radius: 10px;
  }
}
</style>
