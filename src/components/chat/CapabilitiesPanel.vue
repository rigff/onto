<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import {
  listCapabilities,
  type CapabilityEntry,
  type SessionCapabilities,
} from "../../lib/api/capabilities";
import {
  capabilityScopeLabel,
  isMcpRestartPending,
  isMcpServerAllowed,
  isMcpServerEnabled,
  mcpTransportLabel,
  setMcpServerAllowed,
  setMcpServerEnabled,
} from "../../lib/modules/capabilities";
import { restartSessionProcess, tabs as sessionTabs } from "../../lib/modules/session-manager";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import CapabilityEditorDialog from "./CapabilityEditorDialog.vue";
import CapabilityIssues from "./CapabilityIssues.vue";

/** Содержимое экрана возможностей (B9): вкладки MCP, скиллы, команды и
 *  подагенты; тумблеры MCP действуют на сессию, markdown правится тут же. */
const props = defineProps<{ cwd: string; sessionId: string }>();

type TabId = "mcp" | "skills" | "commands" | "agents";
const TAB_ORDER: TabId[] = ["mcp", "skills", "commands", "agents"];
const EMPTY_TEXT: Record<Exclude<TabId, "mcp">, string> = {
  skills: "Скиллов нет: положи SKILL.md в .claude/skills проекта или ~/.claude/skills.",
  commands: "Команд нет: markdown-файлы в .claude/commands дают свои слеш-команды.",
  agents: "Подагентов нет: markdown-файлы в .claude/agents описывают субагентов.",
};

const data = ref<SessionCapabilities | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const restarting = ref(false);
const applyError = ref<string | null>(null);

/** Живой процесс сессии: тумблеры MCP применятся только его перезапуском. */
const sessionTab = computed(
  () => sessionTabs.find((candidate) => candidate.id === props.sessionId) ?? null,
);
const restartPending = computed(() => Boolean(sessionTab.value?.running) && isMcpRestartPending(props.sessionId));

async function applyMcpToggles(): Promise<void> {
  if (restarting.value) return;
  restarting.value = true;
  applyError.value = null;
  try {
    await restartSessionProcess(props.sessionId);
  } catch (caught) {
    applyError.value = describeError(caught);
  } finally {
    restarting.value = false;
  }
}
const activeTab = ref<TabId>("mcp");
const editing = ref<{ kind: string; entry: CapabilityEntry } | null>(null);
const tablistElement = ref<HTMLElement | null>(null);

const tabs = computed(() => {
  const value = data.value;
  return [
    { id: "mcp" as const, label: "MCP", count: value?.mcpServers.length ?? 0 },
    { id: "skills" as const, label: "Скиллы", count: value?.skills.length ?? 0 },
    { id: "commands" as const, label: "Команды", count: value?.commands.length ?? 0 },
    { id: "agents" as const, label: "Подагенты", count: value?.agents.length ?? 0 },
  ];
});

const entries = computed<CapabilityEntry[]>(() => {
  const value = data.value;
  if (!value) return [];
  if (activeTab.value === "skills") return value.skills;
  if (activeTab.value === "commands") return value.commands;
  if (activeTab.value === "agents") return value.agents;
  return [];
});

const kindLabel = computed(() => {
  if (activeTab.value === "skills") return "Скилл";
  if (activeTab.value === "commands") return "Команда";
  return "Подагент";
});

const emptyText = computed(() =>
  activeTab.value === "mcp" ? "" : EMPTY_TEXT[activeTab.value],
);

async function refresh(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    data.value = await listCapabilities(props.cwd);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    loading.value = false;
  }
}

onMounted(() => void refresh());
watch(() => props.cwd, () => void refresh());

function onEnabled(name: string, event: Event): void {
  if (event.target instanceof HTMLInputElement) {
    setMcpServerEnabled(props.sessionId, name, event.target.checked);
    applyError.value = null;
  }
}

function onAllowed(name: string, event: Event): void {
  if (event.target instanceof HTMLInputElement) {
    setMcpServerAllowed(props.sessionId, name, event.target.checked);
    applyError.value = null;
  }
}

function onSaved(): void {
  editing.value = null;
  void refresh();
}

/** Стрелки ходят по вкладкам (roving tabindex, как в role=tablist). */
async function onTabKeydown(event: KeyboardEvent): Promise<void> {
  const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
    : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
  if (step === 0) return;
  event.preventDefault();
  const index = TAB_ORDER.indexOf(activeTab.value);
  const next = TAB_ORDER[(index + step + TAB_ORDER.length) % TAB_ORDER.length];
  if (!next) return;
  activeTab.value = next;
  await nextTick();
  tablistElement.value?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
}
</script>

<template>
  <div class="caps-panel">
    <div v-if="error" class="caps-error" role="alert">
      <span>{{ error }}</span>
      <button class="caps-link" type="button" @click="refresh">Повторить</button>
    </div>
    <CapabilityIssues v-if="data" :issues="data.issues" />

    <div
      ref="tablistElement"
      class="caps-tabs"
      role="tablist"
      aria-label="Разделы возможностей"
      @keydown="onTabKeydown"
    >
      <button
        v-for="tab in tabs"
        :id="`caps-tab-${tab.id}`"
        :key="tab.id"
        class="caps-tab"
        :class="{ active: activeTab === tab.id }"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        :aria-controls="`caps-panel-${tab.id}`"
        :tabindex="activeTab === tab.id ? 0 : -1"
        :data-tab="tab.id"
        @click="activeTab = tab.id"
      >
        {{ tab.label }} <span class="caps-count">{{ tab.count }}</span>
      </button>
    </div>

    <p v-if="loading && !data" class="caps-muted" role="status">Загружаю возможности…</p>

    <div
      v-else-if="activeTab === 'mcp' && data"
      id="caps-panel-mcp"
      class="caps-tabpanel"
      role="tabpanel"
      aria-labelledby="caps-tab-mcp"
    >
      <div v-if="restartPending" class="caps-apply" role="status">
        <span>Тумблеры применятся после перезапуска процесса сессии.</span>
        <button
          class="caps-apply-button"
          type="button"
          :disabled="restarting || Boolean(sessionTab?.busy)"
          v-tooltip="
            restarting
              ? 'Перезапускаю процесс сессии...'
              : sessionTab?.busy
                ? 'Идет ход: дождитесь его конца'
                : 'Перезапустить процесс сессии с новыми тумблерами MCP'
          "
          @click="applyMcpToggles"
        >
          {{ restarting ? "Перезапускаю…" : "Перезапустить процесс" }}
        </button>
      </div>
      <p v-if="applyError" class="caps-error" role="alert">{{ applyError }}</p>
      <p v-if="data.mcpServers.length === 0" class="caps-muted">
        MCP-серверы не найдены. Добавь .mcp.json в папку проекта или mcpServers в ~/.claude.json.
      </p>
      <ul v-else class="caps-list">
        <li
          v-for="server in data.mcpServers"
          :key="server.scope + ':' + server.name"
          class="caps-row"
          :class="{ off: !isMcpServerEnabled(sessionId, server.name) }"
        >
          <div class="caps-row-main">
            <span class="caps-name">{{ server.name }}</span>
            <span class="caps-badge">{{ capabilityScopeLabel(server.scope) }}</span>
            <span class="caps-badge">{{ mcpTransportLabel(server.transport) }}</span>
          </div>
          <p class="caps-summary">{{ server.summary || "нет команды и URL" }}</p>
          <div class="caps-switches">
            <label class="caps-switch" v-tooltip="'Выключенный сервер не запускается в этой сессии'">
              <input
                type="checkbox"
                :checked="isMcpServerEnabled(sessionId, server.name)"
                @change="onEnabled(server.name, $event)"
              />
              <span>включен в сессии</span>
            </label>
            <label
              class="caps-switch"
              :class="{ dim: !isMcpServerEnabled(sessionId, server.name) }"
              v-tooltip="'Инструменты сервера будут выполняться без запроса разрешения'"
            >
              <input
                type="checkbox"
                :disabled="!isMcpServerEnabled(sessionId, server.name)"
                :checked="isMcpServerAllowed(sessionId, server.name)"
                @change="onAllowed(server.name, $event)"
              />
              <span>без подтверждения</span>
            </label>
          </div>
        </li>
      </ul>
    </div>

    <div
      v-else-if="data"
      :id="`caps-panel-${activeTab}`"
      class="caps-tabpanel"
      role="tabpanel"
      :aria-labelledby="`caps-tab-${activeTab}`"
    >
      <p v-if="entries.length === 0" class="caps-muted">{{ emptyText }}</p>
      <ul v-else class="caps-list">
        <li
          v-for="entry in entries"
          :key="entry.scope + ':' + entry.name + ':' + entry.path"
          class="caps-row"
        >
          <div class="caps-row-main">
            <span class="caps-name">
              {{ activeTab === "commands" ? `/${entry.name}` : entry.name }}
            </span>
            <span class="caps-badge">{{ capabilityScopeLabel(entry.scope) }}</span>
            <span v-if="entry.model" class="caps-badge">модель: {{ entry.model }}</span>
            <button
              class="caps-link caps-edit"
              type="button"
              @click="editing = { kind: kindLabel, entry }"
            >
              Изменить
            </button>
          </div>
          <p v-if="entry.description" class="caps-summary">{{ entry.description }}</p>
          <p v-if="entry.argumentHint || entry.tools" class="caps-meta">
            <span v-if="entry.argumentHint">аргументы: {{ entry.argumentHint }}</span>
            <span v-if="entry.tools">инструменты: {{ entry.tools }}</span>
          </p>
        </li>
      </ul>
    </div>

    <CapabilityEditorDialog
      v-if="editing"
      :cwd="cwd"
      :kind="editing.kind"
      :entry="editing.entry"
      @close="editing = null"
      @saved="onSaved"
    />
  </div>
</template>

<style scoped>
.caps-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.caps-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--danger);
  font-size: 12px;
}

.caps-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}

.caps-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.caps-tab:hover {
  color: var(--text);
  background: var(--hover);
}

.caps-tab.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.caps-count {
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}

.caps-tab.active .caps-count {
  color: var(--accent);
}

.caps-tabpanel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 40px;
}

.caps-muted {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.caps-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.caps-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}

.caps-row.off .caps-name,
.caps-row.off .caps-summary {
  color: var(--text-dim);
  text-decoration: line-through;
}

.caps-row-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.caps-name {
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 600;
}

.caps-badge {
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-dim);
  font-size: 11px;
}

.caps-summary {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.caps-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.caps-switches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
}

.caps-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
}

.caps-switch input {
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
}

.caps-switch.dim {
  color: var(--text-dim);
  cursor: default;
}

.caps-link {
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--accent);
  font-size: 12px;
}

.caps-link:hover {
  border-color: var(--border);
  background: var(--hover);
}

/* Тумблеры MCP меняют флаги только следующего запуска процесса сессии. */
.caps-apply {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--warning);
  border-radius: 8px;
  background: var(--warning-soft);
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
}

.caps-apply-button {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--paper);
  color: var(--text-dim);
  font-size: 12px;
}

.caps-apply-button:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.caps-apply-button:disabled {
  opacity: 0.55;
}

/* Действие строки тихое до наведения/фокуса; на тач-экране видно всегда. */
.caps-edit {
  margin-left: auto;
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 0.12s ease,
    border-color 0.12s ease,
    background-color 0.12s ease;
}

.caps-row:hover .caps-edit,
.caps-row:focus-within .caps-edit,
.caps-edit:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

@media (max-width: 720px) {
  .caps-tab {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .caps-edit {
    opacity: 1;
    pointer-events: auto;
  }

  .caps-apply {
    font-size: 13px;
  }

  .caps-apply-button {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .caps-switch {
    min-height: 42px;
    padding: 8px 0;
  }

  .caps-muted,
  .caps-summary,
  .caps-meta,
  .caps-switch,
  .caps-link,
  .caps-error {
    font-size: 13px;
  }

  .caps-switch input {
    width: 18px;
    height: 18px;
  }

  .caps-link {
    min-height: 42px;
    padding: 8px 10px;
  }
}
</style>
