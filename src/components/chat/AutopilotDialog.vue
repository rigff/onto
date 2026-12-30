<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { autonomyOf, formatAutonomyDuration, formatAutonomyEnd } from "../../lib/modules/autonomy";
import {
  AUTONOMY_CUSTOM_TIME_DEFAULT,
  AUTONOMY_DEFAULT_DURATION_MINUTES,
  AUTONOMY_DEFAULTS,
  AUTONOMY_DURATION_CHOICES,
  autonomyLastDurationMinutes,
  globalAutonomySettings,
  rememberAutonomyDuration,
  sessionAutonomyOverrides,
  writeSessionAutonomyOverrides,
  type AutonomyLaunchSettings,
  type AutonomySessionOverrides,
} from "../../lib/modules/autonomy-settings";
import { sameVerifyCommands } from "../../lib/modules/verify-gates";
import { openNightDialog } from "../../lib/modules/night-dialog";
import { openSettingsTab } from "../../lib/modules/settings-tab";
import { startAutopilot, tabs } from "../../lib/modules/session-manager";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import Icon from "../ui/Icon.vue";
import AutopilotSessionSettings from "./AutopilotSessionSettings.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tabId: string }>();
const emit = defineEmits<{ close: [] }>();

type DurationChoice = number | "custom";
const DURATION_OPTIONS: DurationChoice[] = [
  ...AUTONOMY_DURATION_CHOICES.map((choice) => choice.minutes),
  "custom",
];

function initialDuration(): DurationChoice {
  const preset = AUTONOMY_DURATION_CHOICES.find(
    (choice) => choice.minutes === autonomyLastDurationMinutes.value,
  );
  return preset ? preset.minutes : AUTONOMY_DEFAULT_DURATION_MINUTES;
}

/** Настройки сессии: общие, поверх них снимок прошлого запуска и правки диалога. */
function initialSettings(): AutonomyLaunchSettings {
  const base = globalAutonomySettings();
  const state = autonomyOf(props.tabId);
  const fromState: Partial<AutonomyLaunchSettings> = state
    ? {
        thresholdPercent: Math.round(state.contextThreshold),
        guardEnabled: state.guardEnabled,
        maxFailures: state.maxFailures,
        continueDelaySeconds: state.continueDelayMs / 1000,
        retryBaseSeconds: state.retryBaseMs / 1000,
        retryMaxSeconds: state.retryMaxMs / 1000,
        continueText: state.continueText,
        afterCompactText: state.afterCompactText,
        verifyCommands: state.verifyCommands ?? [],
        verifyMaxAttempts: state.verifyMaxAttempts ?? AUTONOMY_DEFAULTS.verifyMaxAttempts,
        budgetUsd: state.budgetUsd ?? AUTONOMY_DEFAULTS.budgetUsd,
      }
    : {};
  return { ...base, ...fromState, ...(sessionAutonomyOverrides[props.tabId] ?? {}) };
}

/** Что в диалоге отличается от общих настроек: это и есть переопределения сессии. */
function diffFromGlobal(value: AutonomyLaunchSettings): AutonomySessionOverrides {
  const base = globalAutonomySettings();
  const diff: AutonomySessionOverrides = {};
  if (value.thresholdPercent !== base.thresholdPercent) diff.thresholdPercent = value.thresholdPercent;
  if (value.guardEnabled !== base.guardEnabled) diff.guardEnabled = value.guardEnabled;
  if (value.maxFailures !== base.maxFailures) diff.maxFailures = value.maxFailures;
  if (value.continueDelaySeconds !== base.continueDelaySeconds) {
    diff.continueDelaySeconds = value.continueDelaySeconds;
  }
  if (value.retryBaseSeconds !== base.retryBaseSeconds) diff.retryBaseSeconds = value.retryBaseSeconds;
  if (value.retryMaxSeconds !== base.retryMaxSeconds) diff.retryMaxSeconds = value.retryMaxSeconds;
  if (value.continueText !== base.continueText) diff.continueText = value.continueText;
  if (value.afterCompactText !== base.afterCompactText) {
    diff.afterCompactText = value.afterCompactText;
  }
  if (!sameVerifyCommands(value.verifyCommands, base.verifyCommands)) {
    diff.verifyCommands = value.verifyCommands;
  }
  if (value.verifyMaxAttempts !== base.verifyMaxAttempts) {
    diff.verifyMaxAttempts = value.verifyMaxAttempts;
  }
  if (value.budgetUsd !== base.budgetUsd) diff.budgetUsd = value.budgetUsd;
  return diff;
}

const instruction = ref("");
const durationMinutes = ref<DurationChoice>(initialDuration());
const customTime = ref(AUTONOMY_CUSTOM_TIME_DEFAULT);
const settings = ref<AutonomyLaunchSettings>(initialSettings());
const hasOverrides = computed(() => Object.keys(sessionAutonomyOverrides[props.tabId] ?? {}).length > 0);
const starting = ref(false);
const error = ref<string | null>(null);
const durationRow = ref<HTMLElement | null>(null);

// Правки диалога сразу становятся переопределениями этой сессии; возврат к общим снимает их.
watch(
  settings,
  (value) => {
    writeSessionAutonomyOverrides(props.tabId, diffFromGlobal(value));
  },
  { deep: true },
);

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".autopilot-instruction" });

/** Идущий ответ: автопилот перезапускает процесс, поэтому запуск закрыт. */
const tabBusy = computed(() => {
  const tab = tabs.find((candidate) => candidate.id === props.tabId);
  return Boolean(tab && tab.busy && tab.running);
});

/** Ближайшее время HH:MM по местным часам (сегодня или завтра). */
function endAtForTime(time: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!match) return null;
  const now = new Date();
  const target = new Date(now);
  target.setHours(Number(match[1]), Number(match[2]), 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return target.getTime();
}

const customEndAt = computed(() =>
  durationMinutes.value === "custom" ? endAtForTime(customTime.value) : null,
);

const endAt = computed<number | null>(() => {
  if (durationMinutes.value === "custom") return customEndAt.value;
  return Date.now() + durationMinutes.value * 60000;
});

/** Валидный дедлайн: «Работать до 01:22 (8 ч)»; ошибка времени - отдельно. */
const endHint = computed(() => {
  const target = endAt.value;
  if (target === null) return null;
  return `Работать ${formatAutonomyEnd(target)} (${formatAutonomyDuration(target - Date.now())})`;
});

const canStart = computed(() => {
  if (starting.value || tabBusy.value) return false;
  return endAt.value !== null;
});

const startTitle = computed(() => {
  if (starting.value) return "Автопилот запускается...";
  if (tabBusy.value) return "Идет ответ: дождитесь конца хода или остановите его";
  if (endAt.value === null) return "Укажите время окончания смены, например 07:30";
  return "Запустить автопилот: Onto сам продолжит работу после каждого ответа";
});

function chooseDuration(value: DurationChoice): void {
  durationMinutes.value = value;
  error.value = null;
}

/** Стрелки, Home и End ходят по вариантам длительности (roving tabindex). */
async function onDurationKeydown(event: KeyboardEvent): Promise<void> {
  const keys: Record<string, (index: number) => number> = {
    ArrowRight: (index) => (index + 1) % DURATION_OPTIONS.length,
    ArrowDown: (index) => (index + 1) % DURATION_OPTIONS.length,
    ArrowLeft: (index) => (index - 1 + DURATION_OPTIONS.length) % DURATION_OPTIONS.length,
    ArrowUp: (index) => (index - 1 + DURATION_OPTIONS.length) % DURATION_OPTIONS.length,
    Home: () => 0,
    End: () => DURATION_OPTIONS.length - 1,
  };
  const move = keys[event.key];
  if (!move) return;
  event.preventDefault();
  const current = Math.max(0, DURATION_OPTIONS.indexOf(durationMinutes.value));
  chooseDuration(DURATION_OPTIONS[move(current)] ?? AUTONOMY_DEFAULT_DURATION_MINUTES);
  await nextTick();
  durationRow.value
    ?.querySelector<HTMLElement>(`[data-duration="${durationMinutes.value}"]`)
    ?.focus();
}

/** Сброс к общим настройкам: правки сессии снимаются, поля показывают общие значения. */
function resetSettings(): void {
  settings.value = globalAutonomySettings();
}

async function submit(): Promise<void> {
  if (!canStart.value) return;
  starting.value = true;
  error.value = null;
  try {
    const minutes = durationMinutes.value === "custom" ? undefined : durationMinutes.value;
    if (minutes !== undefined) rememberAutonomyDuration(minutes);
    await startAutopilot(props.tabId, {
      instruction: instruction.value,
      durationMinutes: minutes,
      endAt: durationMinutes.value === "custom" ? (customEndAt.value ?? undefined) : undefined,
      settings: settings.value,
    });
    emit("close");
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    starting.value = false;
  }
}

function requestClose(): void {
  if (starting.value) return;
  emit("close");
}

function openSettings(): void {
  requestClose();
  openSettingsTab();
}

/** Ночная смена: очередь задач из файла папки и запуск на ночь. */
function openNight(): void {
  requestClose();
  openNightDialog(props.tabId);
}

/** Esc закрывает диалог раньше общей обработки клавиш приложения. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  requestClose();
}

onMounted(() => window.addEventListener("keydown", onKeydown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown, true));
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="autopilot-dialog-title"
        @click.stop
      >
        <header class="dialog-header">
          <div class="dialog-heading">
            <h2 id="autopilot-dialog-title" class="dialog-title">
              <Icon name="autopilot" :size="18" />
              Автопилот
            </h2>
            <p class="subtitle">
              Onto сам продолжит работу после каждого ответа и сожмет контекст, когда тот
              заполнится. Задача, время и настройки действуют на эту сессию.
            </p>
          </div>
          <button
            class="close"
            aria-label="Закрыть"
            v-tooltip="starting ? 'Автопилот запускается: дождитесь конца' : 'Закрыть'"
            :disabled="starting"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <label class="field-label" for="autopilot-task">Задача агенту</label>
        <textarea
          id="autopilot-task"
          v-model="instruction"
          class="task-input autopilot-instruction"
          rows="3"
          placeholder="Например: работай по файлу плана и делай задачи по очереди"
        />
        <span class="field-hint">Оставь поле пустым - Onto продолжит текущую работу</span>

        <span class="field-label" id="autopilot-duration-label">Сколько работать</span>
        <div
          ref="durationRow"
          class="duration-row"
          role="radiogroup"
          aria-labelledby="autopilot-duration-label"
          @keydown="onDurationKeydown"
        >
          <button
            v-for="choice in AUTONOMY_DURATION_CHOICES"
            :key="choice.minutes"
            class="duration-chip"
            :class="{ active: durationMinutes === choice.minutes }"
            role="radio"
            :aria-checked="durationMinutes === choice.minutes"
            :tabindex="durationMinutes === choice.minutes ? 0 : -1"
            :data-duration="choice.minutes"
            @click="chooseDuration(choice.minutes)"
          >
            {{ choice.label }}
          </button>
          <button
            class="duration-chip"
            :class="{ active: durationMinutes === 'custom' }"
            role="radio"
            :aria-checked="durationMinutes === 'custom'"
            :tabindex="durationMinutes === 'custom' ? 0 : -1"
            data-duration="custom"
            @click="chooseDuration('custom')"
          >
            до времени
          </button>
        </div>
        <div class="end-row" aria-live="polite">
          <input
            v-if="durationMinutes === 'custom'"
            v-model="customTime"
            class="time-input"
            type="time"
            aria-label="Время окончания"
          />
          <span v-if="endHint" class="end-hint">{{ endHint }}</span>
          <span v-else class="end-hint invalid">Укажи время, например 07:30</span>
        </div>

        <AutopilotSessionSettings
          v-model="settings"
          :has-overrides="hasOverrides"
          @reset="resetSettings"
          @open-settings="openSettings"
        />

        <p v-if="tabBusy" class="dialog-notice" role="status">
          Идет ответ: дождись конца хода или останови его, затем запусти автопилот.
        </p>
        <p v-if="error" class="dialog-error" role="alert">{{ error }}</p>

        <div class="actions">
          <button
            class="night-link"
            type="button"
            :disabled="starting"
            v-tooltip="starting ? 'Автопилот запускается: дождитесь конца' : 'Открыть настройки ночной смены'"
            @click="openNight"
          >
            Ночная смена…
          </button>
          <button
            class="cancel"
            :disabled="starting"
            v-tooltip="starting ? 'Автопилот запускается: дождитесь конца' : 'Закрыть без запуска'"
            @click="requestClose"
          >
            Отмена
          </button>
          <button class="start" :disabled="!canStart" v-tooltip="startTitle" @click="submit">
            {{ starting ? "Запуск..." : "Запустить" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.dialog {
  width: 500px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.dialog-heading {
  min-width: 0;
}

.dialog-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text);
}

.subtitle {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  transition: color 0.12s ease, background-color 0.12s ease;
}

.close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.close:disabled {
  opacity: 0.45;
}

.field-label {
  margin-top: 4px;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.task-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
  min-height: 72px;
}

.task-input::placeholder {
  color: var(--text-faint);
}

.task-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.field-hint {
  margin-top: -2px;
  color: var(--text-faint);
  font-size: 11px;
}

.duration-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.duration-chip {
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  transition: color 0.12s ease, background-color 0.12s ease, border-color 0.12s ease, transform 0.1s ease;
}

.duration-chip:hover {
  color: var(--text);
  background: var(--hover);
}

.duration-chip:active {
  transform: scale(0.96);
}

.duration-chip.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.end-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-height: 22px;
}

.time-input {
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 13px;
}

.end-hint {
  color: var(--text-faint);
  font-size: 12px;
}

.end-hint.invalid {
  color: var(--warning);
}

.dialog-notice {
  margin: 0;
  color: var(--warning);
  font-size: 12px;
  line-height: 1.4;
}

.dialog-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}

.night-link {
  margin-right: auto;
  padding: 7px 2px;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 13px;
}

.night-link:hover:not(:disabled) {
  text-decoration: underline;
}

.night-link:disabled {
  opacity: 0.55;
}

.cancel {
  padding: 7px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
}

.cancel:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.start {
  padding: 7px 16px;
  background: var(--accent-fill);
  border: 1px solid var(--accent-fill);
  border-radius: 6px;
  color: var(--on-accent);
}

.start:hover:not(:disabled) {
  filter: brightness(1.08);
}

.start:disabled,
.cancel:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .backdrop {
    align-items: flex-end;
  }

  .dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    border-radius: 16px 16px 0 0;
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
  }

  .dialog-title {
    font-size: 18px;
  }

  .subtitle {
    font-size: 13px;
  }

  .task-input,
  .time-input {
    font-size: 16px;
  }

  .time-input {
    min-height: 44px;
    padding: 8px 10px;
  }

  .duration-chip {
    min-height: 42px;
    padding: 9px 14px;
    font-size: 14px;
  }

  .close {
    width: 42px;
    height: 42px;
  }

  .field-hint,
  .end-hint {
    font-size: 12px;
  }

  .actions {
    gap: 10px;
  }

  .cancel,
  .start {
    flex: 1;
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .duration-chip:active {
    transform: none;
  }
}
</style>
