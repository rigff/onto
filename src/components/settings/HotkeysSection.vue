<script setup lang="ts">
import { HOTKEY_GROUPS } from "../../lib/modules/hotkey-reference";
</script>

<template>
  <section class="hotkeys-section">
    <h2 class="section-title">Горячие клавиши</h2>
    <p class="section-hint">Основные сочетания; в меню, диалогах и списках работают стрелки, Home и End, а Esc закрывает верхний слой</p>
    <div class="hotkey-groups">
      <div v-for="group in HOTKEY_GROUPS" :key="group.title" class="hotkey-group">
        <h3 class="hotkey-group-title">{{ group.title }}</h3>
        <div
          v-for="entry in group.entries"
          :key="`${group.title}:${entry.action}`"
          class="hotkey-row"
        >
          <span class="hotkey-action">{{ entry.action }}</span>
          <kbd class="hotkey-keys">{{ entry.keys }}</kbd>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.hotkeys-section {
  flex-shrink: 0;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint {
  margin: 3px 0 10px;
  font-size: 12px;
  color: var(--text-dim);
}

.hotkey-groups {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-items: start;
}

.hotkey-group {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}

.hotkey-group-title {
  margin: 0 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-dim);
}

.hotkey-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  padding: 4px 0;
  font-size: 13px;
  line-height: 1.35;
}

.hotkey-action {
  min-width: 0;
  color: var(--text);
}

.hotkey-keys {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 11px;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }

  .hotkey-groups {
    grid-template-columns: minmax(0, 1fr);
  }

  .hotkey-row {
    font-size: 14px;
  }
}
</style>
