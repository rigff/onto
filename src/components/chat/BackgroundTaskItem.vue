<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";

import { readTaskOutput } from "../../lib/api/sessions";
import { stopBackgroundProcess } from "../../lib/modules/session-manager";
import { formatElapsedSeconds } from "../../lib/modules/timestamps";
import type { BackgroundTask } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tabId: string; task: BackgroundTask; processAlive: boolean }>();

const STATUS_LABELS: Record<BackgroundTask["status"], string> = {
  running: "работает",
  completed: "завершен",
  failed: "ошибка",
  stopped: "остановлен",
};

const expanded = ref(false);
const logText = ref<string | null>(null);
const logError = ref<string | null>(null);
const stopping = ref(false);
const now = ref(Date.now());
let logTimer: number | undefined;
let clockTimer: number | undefined;

const title = computed(() => props.task.description || "Фоновая команда");
const elapsedLabel = computed(() => {
  if (props.task.status === "running") return formatElapsedSeconds(now.value - props.task.startedAt);
  if (props.task.finishedAt === undefined) return null;
  return formatElapsedSeconds(props.task.finishedAt - props.task.startedAt);
});

const logElement = useTemplateRef<HTMLElement>("logElement");

async function loadLog(): Promise<void> {
  const path = props.task.outputFile;
  if (!path) {
    logText.value = null;
    logError.value = "Файл лога неизвестен";
    return;
  }
  try {
    const text = await readTaskOutput(path);
    // Лог обновляется по таймеру: если пользователь отмотал вверх, держим
    // его позицию; догоняем низ только когда он и так у нижнего края.
    const element = logElement.value;
    const nearBottom = !element || element.scrollHeight - element.scrollTop - element.clientHeight < 32;
    const previousScrollTop = element?.scrollTop ?? 0;
    logText.value = text;
    logError.value = null;
    await nextTick();
    const target = logElement.value;
    if (target) target.scrollTop = nearBottom ? target.scrollHeight : previousScrollTop;
  } catch (error) {
    logText.value = null;
    logError.value = error instanceof Error ? error.message : String(error);
  }
}

function stopLogPolling(): void {
  window.clearInterval(logTimer);
  logTimer = undefined;
}

function startClock(): void {
  if (clockTimer !== undefined) return;
  now.value = Date.now();
  clockTimer = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
}

// Лог грузим при развороте; у работающего процесса обновляем его по таймеру.
watch(expanded, (value) => {
  stopLogPolling();
  if (!value) return;
  void loadLog();
  if (props.task.status === "running") {
    logTimer = window.setInterval(() => void loadLog(), 1500);
  }
});

watch(
  () => props.task.status,
  (status) => {
    if (status === "running") {
      startClock();
      return;
    }
    window.clearInterval(clockTimer);
    clockTimer = undefined;
    now.value = Date.now();
    stopLogPolling();
    if (expanded.value) void loadLog();
  },
);

if (props.task.status === "running") startClock();

onBeforeUnmount(() => {
  stopLogPolling();
  window.clearInterval(clockTimer);
});

async function stop(): Promise<void> {
  if (stopping.value) return;
  stopping.value = true;
  try {
    await stopBackgroundProcess(props.tabId, props.task.id);
  } finally {
    stopping.value = false;
  }
}
</script>

<template>
  <div class="task-item" :class="task.status">
    <div class="task-row">
      <button
        class="task-toggle"
        v-tooltip="expanded ? 'Свернуть лог' : 'Показать лог'"
        @click="expanded = !expanded"
      >
        <Icon class="row-icon" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
        <span class="task-dot" :class="task.status" />
        <span class="task-title" v-tooltip="task.command || task.description">{{ title }}</span>
        <span class="task-status">
          {{ STATUS_LABELS[task.status] }}<template v-if="elapsedLabel"> · {{ elapsedLabel }}</template>
        </span>
      </button>
      <button
        v-if="task.status === 'running'"
        class="task-stop"
        :disabled="stopping || !processAlive"
        v-tooltip="'Остановить фоновый процесс'"
        @click="stop"
      >
        <Icon name="stop" :size="11" />
        Выключить
      </button>
    </div>
    <Transition name="fold">
      <div v-if="expanded" class="task-log-wrap fold">
        <div class="fold-inner">
          <pre v-if="logError" class="task-log error">{{ logError }}</pre>
          <pre v-else-if="logText === null" class="task-log">Загрузка...</pre>
          <pre v-else ref="logElement" class="task-log">{{ logText || "(лог пока пуст)" }}</pre>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.task-item {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}

.task-item.running {
  border-color: var(--accent-border);
}

.task-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.task-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  background: transparent;
  border: none;
  color: var(--text-dim);
  font-size: 12px;
  text-align: left;
}

.task-toggle:hover {
  color: var(--text);
}

.task-dot {
  position: relative;
  top: 1px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
  flex-shrink: 0;
}

.task-dot.running {
  background: var(--accent);
  animation: pulse 2.4s ease-in-out infinite;
}

.task-dot.completed {
  background: var(--green);
}

.task-dot.failed {
  background: var(--danger);
}

.task-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-family: var(--mono);
}

.task-status {
  flex-shrink: 0;
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}

.task-stop {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: 6px;
  padding: 2px 8px;
  border: 1px solid var(--danger);
  border-radius: 6px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 11px;
  flex-shrink: 0;
}

.task-stop:hover:not(:disabled) {
  background: var(--danger);
  color: var(--bg);
}

.task-stop:disabled {
  opacity: 0.4;
  cursor: default;
}

.task-log-wrap {
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.task-log {
  margin: 0;
  padding: 8px 10px;
  max-height: 180px;
  overflow: auto;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-dim);
  white-space: pre-wrap;
  word-break: break-word;
}

.task-log.error {
  color: var(--danger);
}

@media (max-width: 720px) {
  /* На тач-экране строка задачи и кнопка остановки - мишени 42px. */
  .task-toggle {
    min-height: 42px;
    padding: 8px;
    font-size: 13px;
  }

  .task-stop {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .task-log {
    font-size: 12px;
  }
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .task-dot.running {
    animation: none;
  }
}
</style>
