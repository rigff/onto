<script setup lang="ts">
import { computed, ref } from "vue";

import { folderPresetEntries, folderPresetSummary } from "../../lib/modules/folder-presets";
import Icon from "../ui/Icon.vue";
import FolderPresetEditor from "./FolderPresetEditor.vue";

/** Список папок с пресетами: раскрытие показывает редактор пресета. */
const openCwd = ref<string | null>(null);

function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

const entries = computed(() =>
  folderPresetEntries().map((entry) => ({
    cwd: entry.cwd,
    name: folderName(entry.cwd),
    summary: folderPresetSummary(entry.preset) ?? "",
  })),
);

function toggle(cwd: string): void {
  openCwd.value = openCwd.value === cwd ? null : cwd;
}
</script>

<template>
  <section class="folder-presets-section">
    <h2 class="section-title">Пресеты папок</h2>
    <p class="section-hint">
      Модель, режим разрешений, настройки автопилота и стартовый промпт для новых сессий в папке
    </p>
    <p v-if="entries.length === 0" class="presets-empty">
      Пресетов пока нет. Откройте новую сессию (кнопка «+» в полосе вкладок) и настройте
      блок «Пресет папки»: он запомнится и применится к следующим сессиям в этой папке.
    </p>
    <div
      v-for="entry in entries"
      :key="entry.cwd"
      class="preset-item"
      :class="{ open: openCwd === entry.cwd }"
    >
      <button class="preset-header" :aria-expanded="openCwd === entry.cwd" @click="toggle(entry.cwd)">
        <Icon
          class="preset-chevron"
          name="chevron"
          :size="12"
          :rotate="openCwd === entry.cwd ? 90 : 0"
        />
        <span class="preset-text">
          <span class="preset-line">
            <span class="preset-name">{{ entry.name }}</span>
            <span class="preset-path">{{ entry.cwd }}</span>
          </span>
          <span class="preset-summary">{{ entry.summary }}</span>
        </span>
      </button>
      <Transition name="fold">
        <div v-if="openCwd === entry.cwd" class="fold">
          <div class="fold-inner preset-body">
            <FolderPresetEditor :cwd="entry.cwd" />
          </div>
        </div>
      </Transition>
    </div>
  </section>
</template>

<style scoped>
.folder-presets-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint {
  margin: -4px 0 2px;
  font-size: 12px;
  color: var(--text-dim);
}

.presets-empty {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.45;
}

.preset-item {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  overflow: clip;
}

.preset-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 9px 12px;
  border: none;
  background: transparent;
  text-align: left;
  transition: background-color 0.12s ease;
}

.preset-header:hover {
  background: var(--hover);
}

.preset-item.open .preset-header {
  border-bottom: 1px solid var(--border);
}

.preset-chevron {
  flex-shrink: 0;
  margin-top: 3px;
  color: var(--text-faint);
}

.preset-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.preset-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.preset-name {
  flex-shrink: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.preset-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 11px;
}

.preset-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  font-size: 12px;
}

.preset-body {
  padding: 10px 12px 12px;
}

@media (max-width: 720px) {
  .preset-header {
    min-height: 42px;
    padding: 10px 12px;
  }

  .preset-name {
    font-size: 14px;
  }

  .preset-summary {
    font-size: 13px;
  }

  .presets-empty {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .preset-header {
    transition: none;
  }
}
</style>
