<script setup lang="ts">
import { ref } from "vue";

import { openInExplorer } from "../../lib/api/files";
import { isTauri } from "../../lib/api/transport";
import { reloadSession } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import Composer from "./Composer.vue";
import MessageList from "./MessageList.vue";
import ModelSwitcher from "./ModelSwitcher.vue";
import PermissionCard from "./PermissionCard.vue";
import PlanApprovalCard from "./PlanApprovalCard.vue";
import QuestionCard from "./QuestionCard.vue";
import QueuePanel from "./QueuePanel.vue";
import SessionTitle from "./SessionTitle.vue";
import StatusBar from "./StatusBar.vue";
import TasksPanel from "./TasksPanel.vue";

const props = defineProps<{ tab: SessionTab }>();

const reloading = ref(false);
/** Ошибка перечитывания истории: лента остается прежней, сообщение у шапки. */
const reloadError = ref<string | null>(null);
let reloadErrorTimer: number | undefined;
/** Проводник есть только на машине с приложением: в браузере кнопка не нужна. */
const canOpenExplorer = isTauri();

/** Открывает рабочий каталог сессии в системном проводнике. */
function openFolder(): void {
  void openInExplorer(props.tab.cwd).catch((error: unknown) => {
    console.error("[onto] Не удалось открыть папку:", error);
  });
}

/** Перечитывает историю с диска: подхватывает параллельные изменения из терминала. */
async function reload(): Promise<void> {
  if (reloading.value) return;
  reloading.value = true;
  reloadError.value = null;
  try {
    const loaded = await reloadSession(props.tab.id);
    if (!loaded) {
      reloadError.value = "Не удалось обновить сессию";
      window.clearTimeout(reloadErrorTimer);
      reloadErrorTimer = window.setTimeout(() => {
        reloadError.value = null;
      }, 4000);
    }
  } finally {
    reloading.value = false;
  }
}
</script>

<template>
  <section class="session-view">
    <header class="session-header">
      <div class="session-info">
        <SessionTitle :tab="tab" />
        <div class="cwd-row">
          <span class="session-cwd" :title="tab.cwd">{{ tab.cwd }}</span>
          <button
            v-if="canOpenExplorer"
            class="open-cwd"
            title="Открыть папку в проводнике"
            @click="openFolder"
          >
            <Icon class="row-icon" name="folderOpen" :size="12" />
          </button>
        </div>
      </div>
      <div class="session-actions">
        <span v-if="reloadError" class="reload-error" role="status">{{ reloadError }}</span>
        <ModelSwitcher :tab="tab" />
        <button
          class="reload"
          :class="{ spinning: reloading }"
          :disabled="tab.busy"
          title="Обновить сессию: перечитать историю с диска"
          @click="reload"
        >
          <Icon name="refresh" :size="14" />
        </button>
      </div>
    </header>
    <!-- Свой экземпляр ленты на вкладку: состояние карточек и прокрутки
         не переезжает между сессиями, окно рендера стартует с хвоста. -->
    <MessageList :key="tab.id" :tab="tab" />
    <QuestionCard
      v-if="tab.pendingPermission?.toolName === 'AskUserQuestion'"
      :key="tab.pendingPermission.requestId"
      :tab="tab"
    />
    <PlanApprovalCard
      v-else-if="tab.pendingPermission?.toolName === 'ExitPlanMode'"
      :key="tab.pendingPermission.requestId"
      :tab="tab"
    />
    <PermissionCard v-else-if="tab.pendingPermission" :tab="tab" />
    <TasksPanel :tab="tab" />
    <QueuePanel :tab-id="tab.id" :items="tab.queued" />
    <Composer :tab="tab" />
    <StatusBar :tab="tab" />
  </section>
</template>

<style scoped>
.session-view {
  /* Контейнер для адаптивных правил потомков: по его ширине прячутся
     мини-карта, чипы статус-бара и подсказки инструментов. */
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.session-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--border);
  background: transparent;
}

.session-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.cwd-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.session-cwd {
  font-size: 12px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Иконка проводника у пути: видна только при наведении на строку пути.
   Квадратная кнопка центрует иконку ровно по середине строки пути, а
   row-icon опускает ее на пиксель к оптическому центру текста. */
.open-cwd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-faint);
  opacity: 0;
  transition:
    opacity 0.15s ease,
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
}

.cwd-row:hover .open-cwd,
.open-cwd:focus-visible {
  opacity: 1;
}

.open-cwd:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.open-cwd:active {
  transform: scale(0.9);
}

.session-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.reload-error {
  color: var(--danger);
  font-size: 12px;
}

.reload {
  display: inline-flex;
  align-items: center;
  padding: 5px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--text-faint);
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease,
    opacity 0.15s ease,
    transform 0.12s ease;
}

.reload:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-high);
  border-color: var(--border);
}

.reload:not(:disabled):active {
  transform: scale(0.9);
}

.reload:disabled {
  opacity: 0.4;
  cursor: default;
}

.reload.spinning :deep(svg) {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .session-header {
    gap: 8px;
    padding: 6px 10px 6px 12px;
  }

  .session-info {
    gap: 0;
  }

  .session-cwd {
    font-size: 12px;
  }

  .session-actions {
    gap: 2px;
  }

  .reload {
    justify-content: center;
    min-width: 42px;
    min-height: 42px;
    padding: 10px;
    border-radius: 10px;
  }

  .reload svg {
    width: 17px;
    height: 17px;
  }

  /* Проводник только в окне Tauri: там наведение есть, на телефоне кнопка
     скрыта, а на тач-экране показывать ее по фокусу не нужно. */
  .open-cwd {
    width: 30px;
    height: 30px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .open-cwd:active,
  .reload:not(:disabled):active {
    transform: none;
  }
}
</style>
