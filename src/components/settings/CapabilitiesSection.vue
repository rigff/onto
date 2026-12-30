<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { listCapabilities, type SessionCapabilities } from "../../lib/api/capabilities";
import { openCapabilitiesDialog } from "../../lib/modules/capabilities-dialog";
import { folderLabel } from "../../lib/modules/history-search-format";
import { activateTab, activeTab, recentSessions } from "../../lib/modules/session-manager";
import CapabilityIssues from "../chat/CapabilityIssues.vue";

/** Настройки -> Возможности: сводка MCP, скиллов, команд и подагентов для
 *  выбранной папки, сломанные конфиги и вход в экран возможностей сессии. */
const selectedCwd = ref(activeTab.value?.cwd ?? recentSessions.value[0]?.cwd ?? "");
const data = ref<SessionCapabilities | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);

const folderOptions = computed(() => {
  const seen = new Map<string, string>();
  if (activeTab.value?.cwd) seen.set(activeTab.value.cwd, folderLabel(activeTab.value.cwd));
  for (const session of recentSessions.value) {
    if (session.cwd && !seen.has(session.cwd)) seen.set(session.cwd, folderLabel(session.cwd));
  }
  return [...seen.entries()].map(([cwd, label]) => ({ cwd, label }));
});

/** Активная вкладка с выбранной папкой: только для нее есть тумблеры сессии. */
const activeTabForFolder = computed(() =>
  activeTab.value && activeTab.value.cwd === selectedCwd.value ? activeTab.value : null,
);

async function refresh(): Promise<void> {
  if (!selectedCwd.value) {
    data.value = null;
    return;
  }
  loading.value = true;
  error.value = null;
  try {
    data.value = await listCapabilities(selectedCwd.value);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    loading.value = false;
  }
}

watch(selectedCwd, () => void refresh(), { immediate: true });

/** Экран возможностей живет в окне сессии: переходим на вкладку и открываем. */
function openForActiveTab(): void {
  const tab = activeTabForFolder.value;
  if (!tab) return;
  activateTab(tab.id);
  openCapabilitiesDialog(tab.id);
}
</script>

<template>
  <section class="capabilities-section">
    <h2 class="section-title">Возможности</h2>
    <p class="section-hint">
      MCP-серверы, скиллы, кастомные команды и подагенты читаются из ~/.claude.json, .mcp.json и
      .claude папки проекта. Тумблеры MCP и редактор markdown открываются в экране возможностей сессии.
    </p>
    <label class="capabilities-folder-row">
      <span class="capabilities-folder-label">Папка проекта</span>
      <select v-model="selectedCwd" class="capabilities-folder-select" aria-label="Папка проекта">
        <option v-if="folderOptions.length === 0" value="">Нет недавних папок</option>
        <option v-for="option in folderOptions" :key="option.cwd" :value="option.cwd">
          {{ option.label }}
        </option>
      </select>
    </label>
    <p v-if="loading && !data" class="capabilities-muted" role="status">Загружаю возможности…</p>
    <p v-if="error" class="capabilities-error" role="alert">{{ error }}</p>
    <div v-if="data" class="capabilities-counts">
      <span class="capabilities-count"><b>{{ data.mcpServers.length }}</b> MCP</span>
      <span class="capabilities-count"><b>{{ data.skills.length }}</b> скиллов</span>
      <span class="capabilities-count"><b>{{ data.commands.length }}</b> команд</span>
      <span class="capabilities-count"><b>{{ data.agents.length }}</b> подагентов</span>
    </div>
    <CapabilityIssues v-if="data" :issues="data.issues" />
    <button
      v-if="activeTabForFolder"
      class="capabilities-open"
      type="button"
      @click="openForActiveTab"
    >
      Открыть возможности сессии…
    </button>
    <p v-else class="capabilities-muted">
      Экран возможностей с тумблерами открывается для активной вкладки сессии.
    </p>
  </section>
</template>

<style scoped>
.capabilities-section {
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

.capabilities-folder-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.capabilities-folder-label {
  color: var(--text);
  font-size: 13px;
}

.capabilities-folder-select {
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

.capabilities-folder-select:focus-visible,
.capabilities-open:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.capabilities-muted {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.capabilities-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.capabilities-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.capabilities-count {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
}

.capabilities-count b {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.capabilities-open {
  align-self: flex-start;
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--accent-border);
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 13px;
}

.capabilities-open:hover {
  background: var(--hover);
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint,
  .capabilities-folder-label {
    font-size: 14px;
  }

  .capabilities-folder-select {
    height: 42px;
    font-size: 16px;
  }

  .capabilities-open {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 14px;
  }

  .capabilities-muted,
  .capabilities-error,
  .capabilities-count {
    font-size: 13px;
  }
}
</style>
