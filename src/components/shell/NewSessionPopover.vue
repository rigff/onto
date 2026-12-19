<script setup lang="ts">
import { onMounted, ref } from "vue";
import { open } from "@tauri-apps/plugin-dialog";

import { loadHomeDir } from "../../lib/modules/home-dir";
import { createSession, newSessionDialogOpen } from "../../lib/modules/session-manager";

const LAST_CWD_KEY = "onto.last-cwd";

const cwd = ref(localStorage.getItem(LAST_CWD_KEY) ?? "");

onMounted(async () => {
  // Без сохраненного каталога подставляем домашний: подходит для обеих ОС.
  if (!cwd.value) cwd.value = await loadHomeDir();
});

async function pickFolder(): Promise<void> {
  const selected = await open({ directory: true, defaultPath: cwd.value || undefined });
  if (typeof selected === "string") {
    cwd.value = selected;
  }
}

async function create(): Promise<void> {
  const trimmed = cwd.value.trim();
  if (!trimmed) return;
  localStorage.setItem(LAST_CWD_KEY, trimmed);
  await createSession(trimmed);
}
</script>

<template>
  <div class="popover">
    <p class="popover-title">Новая сессия</p>
    <p class="popover-label">Рабочий каталог Claude Code</p>
    <div class="cwd-row">
      <input
        v-model="cwd"
        class="cwd-input"
        placeholder="Путь к папке проекта"
        @keydown.enter="create"
      />
      <button class="browse" title="Выбрать папку" @click="pickFolder">Обзор</button>
    </div>
    <div class="actions">
      <button class="cancel" @click="newSessionDialogOpen = false">Отмена</button>
      <button class="create" :disabled="!cwd.trim()" @click="create">Создать</button>
    </div>
  </div>
</template>

<style scoped>
.popover {
  position: fixed;
  top: 44px;
  right: 12px;
  width: 420px;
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
</style>
