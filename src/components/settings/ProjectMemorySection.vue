<script setup lang="ts">
import { computed, ref } from "vue";

import { folderLabel } from "../../lib/modules/history-search-format";
import { activeTab, recentSessions } from "../../lib/modules/session-manager";
import ProjectMemoryEditor from "./ProjectMemoryEditor.vue";

/** Настройки -> Память: редактор CLAUDE.md и AGENTS.md выбранной папки. */
const selectedCwd = ref(activeTab.value?.cwd ?? recentSessions.value[0]?.cwd ?? "");

const folderOptions = computed(() => {
  const seen = new Map<string, string>();
  if (activeTab.value?.cwd) seen.set(activeTab.value.cwd, folderLabel(activeTab.value.cwd));
  for (const session of recentSessions.value) {
    if (session.cwd && !seen.has(session.cwd)) seen.set(session.cwd, folderLabel(session.cwd));
  }
  return [...seen.entries()].map(([cwd, label]) => ({ cwd, label }));
});
</script>

<template>
  <section class="memory-section">
    <h2 class="section-title">Память проекта</h2>
    <p class="section-hint">
      Инструкции и решения для агента: CLAUDE.md и AGENTS.md в папке проекта и глобальный
      ~/.claude/CLAUDE.md. Их читает Claude Code при старте сессии в этой папке.
    </p>
    <label class="memory-folder-row">
      <span class="memory-folder-label">Папка проекта</span>
      <select v-model="selectedCwd" class="memory-folder-select" aria-label="Папка проекта">
        <option v-if="folderOptions.length === 0" value="">Нет недавних папок</option>
        <option v-for="option in folderOptions" :key="option.cwd" :value="option.cwd">
          {{ option.label }}
        </option>
      </select>
    </label>
    <ProjectMemoryEditor v-if="selectedCwd" :cwd="selectedCwd" />
    <p v-else class="section-hint">
      Откройте сессию или создайте новую: здесь появится ее папка с файлами памяти.
    </p>
  </section>
</template>

<style scoped>
.memory-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title {
  margin: 0;
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
}

.section-hint {
  margin: -6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.memory-folder-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.memory-folder-label {
  color: var(--text);
  font-size: 13px;
}

.memory-folder-select {
  min-width: 0;
  flex: 1;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
}

.memory-folder-select:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

@media (max-width: 720px) {
  .memory-folder-select {
    height: 42px;
    font-size: 16px;
  }
}
</style>
