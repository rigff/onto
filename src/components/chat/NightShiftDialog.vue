<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { readNightQueue, writeNightQueue } from "../../lib/api/night";
import { autonomyOf, autonomyStatusText, formatUsd } from "../../lib/modules/autonomy";
import {
  AUTONOMY_BUDGET_MAX_USD,
  AUTONOMY_DEFAULT_DURATION_MINUTES,
  AUTONOMY_DURATION_CHOICES,
  autonomyVerifyCommands,
  globalAutonomySettings,
  rememberAutonomyDuration,
  sessionAutonomyOverrides,
} from "../../lib/modules/autonomy-settings";
import { plural } from "../../lib/modules/activity-summary";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { shiftReviewScope } from "../../lib/modules/change-review";
import { openChangeReview } from "../../lib/modules/change-review-dialog";
import { closeNightDialog } from "../../lib/modules/night-dialog";
import {
  buildNightInstruction,
  NIGHT_QUEUE_FILE_NAME,
  nightQueueSummary,
  pendingNightTasks,
} from "../../lib/modules/night-shift";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { openRetroDialog } from "../../lib/modules/retro-dialog";
import { startAutopilot, tabs } from "../../lib/modules/session-manager";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import SettingsNumberRow from "../settings/SettingsNumberRow.vue";

/** Ночная смена (B10): очередь задач из .onto-night.md папки сессии,
 *  длительность и лимит расходов; запуск идет через автопилот с проверками,
 *  а после завершения здесь же входы в ретро и ревью изменений смены. */
const props = defineProps<{ tabId: string }>();

const tab = computed(() => tabs.find((candidate) => candidate.id === props.tabId) ?? null);
const folderPath = computed(() => tab.value?.cwd ?? "");
const state = computed(() => autonomyOf(props.tabId));
const active = computed(() => state.value?.status === "active");
const finished = computed(() => state.value?.status === "finished");
const tabBusy = computed(() => Boolean(tab.value && tab.value.busy && tab.value.running));

const text = ref("");
const savedRaw = ref("");
const queuePath = ref("");
const tasks = ref<Awaited<ReturnType<typeof readNightQueue>>["tasks"]>([]);
const loading = ref(false);
const saving = ref(false);
const starting = ref(false);
const reviewBusy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
/** Подтверждение закрытия с несохраненными правками очереди. */
const confirmClose = ref(false);
const duration = ref<number>(AUTONOMY_DEFAULT_DURATION_MINUTES);
const budget = ref(
  sessionAutonomyOverrides[props.tabId]?.budgetUsd ?? globalAutonomySettings().budgetUsd,
);
const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".night-close" });

let disposed = false;
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  void loadQueue();
});
onBeforeUnmount(() => {
  disposed = true;
  disposeOverlay?.();
});

const dirty = computed(() => text.value !== savedRaw.value);
const queueSummary = computed(() => nightQueueSummary(tasks.value));
const verifyHint = computed(() => {
  const count = autonomyVerifyCommands.value.length;
  if (count === 0) return "не заданы: добавьте их в настройках автопилота или в диалоге запуска";
  return `${count} ${plural(count, "команда", "команды", "команд")} из настроек автопилота`;
});
const canStart = computed(
  () =>
    !loading.value &&
    !saving.value &&
    !starting.value &&
    !tabBusy.value &&
    !active.value &&
    (dirty.value || pendingNightTasks(tasks.value).length > 0),
);
/** Почему «Запустить смену» сейчас недоступна (подсказка у disabled-кнопки). */
const startHint = computed(() => {
  if (active.value) return "Смена уже идет: дождитесь ее конца или остановите ее";
  if (tabBusy.value) return "Идет ответ: дождитесь конца хода или остановите его";
  if (loading.value || saving.value || starting.value) return "";
  if (!(dirty.value || pendingNightTasks(tasks.value).length > 0)) {
    return "В очереди нет открытых задач: добавьте строку «- [ ] задача»";
  }
  return "";
});

/** Закрытие диалога: несохраненные правки очереди просят подтверждение,
 *  а запуск смены не дает закрыть окно посреди работы. */
function requestClose(): void {
  if (starting.value) return;
  if (dirty.value && !confirmClose.value) {
    confirmClose.value = true;
    return;
  }
  confirmClose.value = false;
  closeNightDialog();
}

async function loadQueue(): Promise<void> {
  const current = tab.value;
  if (!current) return;
  loading.value = true;
  error.value = null;
  try {
    const queue = await readNightQueue(current.cwd);
    if (disposed) return;
    queuePath.value = queue.path;
    text.value = queue.raw;
    savedRaw.value = queue.raw;
    tasks.value = queue.tasks;
  } catch (caught) {
    if (!disposed) error.value = describeError(caught);
  } finally {
    if (!disposed) loading.value = false;
  }
}

async function persistQueue(): Promise<boolean> {
  const current = tab.value;
  if (!current) return false;
  const queue = await writeNightQueue(current.cwd, text.value);
  queuePath.value = queue.path;
  text.value = queue.raw;
  savedRaw.value = queue.raw;
  tasks.value = queue.tasks;
  return true;
}

async function saveQueue(): Promise<void> {
  // Пока смена идет, агент сам отмечает [x] в файле: запись из устаревшего
  // поля затерла бы его прогресс.
  if (saving.value || starting.value || loading.value || active.value) return;
  saving.value = true;
  error.value = null;
  notice.value = null;
  try {
    if (await persistQueue()) notice.value = `Очередь сохранена: ${queueSummary.value}`;
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    saving.value = false;
  }
}

async function submit(): Promise<void> {
  const current = tab.value;
  if (!current || !canStart.value) return;
  starting.value = true;
  error.value = null;
  notice.value = null;
  try {
    if (dirty.value) await persistQueue();
    const instruction = buildNightInstruction(tasks.value, queuePath.value || NIGHT_QUEUE_FILE_NAME);
    if (!instruction) {
      error.value = "В очереди нет открытых задач: отметьте их как - [ ] или допишите новую";
      return;
    }
    rememberAutonomyDuration(duration.value);
    // Переопределения сессии из диалога автопилота (проверки, guard, порог)
    // тоже учитываются: ночная смена - тот же автопилот.
    const overrides = sessionAutonomyOverrides[current.id] ?? {};
    await startAutopilot(current.id, {
      instruction,
      durationMinutes: duration.value,
      settings: { ...globalAutonomySettings(), ...overrides, budgetUsd: budget.value },
    });
    closeNightDialog();
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    starting.value = false;
  }
}

function selectDuration(minutes: number): void {
  duration.value = minutes;
  rememberAutonomyDuration(minutes);
}

/** Стрелки, Home и End переключают длительность, как у радиогруппы. */
function onDurationKeydown(event: KeyboardEvent): void {
  const choices = AUTONOMY_DURATION_CHOICES;
  const index = choices.findIndex((choice) => choice.minutes === duration.value);
  let next = index;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % choices.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
    next = (index - 1 + choices.length) % choices.length;
  } else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = choices.length - 1;
  else return;
  event.preventDefault();
  const choice = choices[next];
  if (!choice) return;
  selectDuration(choice.minutes);
  void nextTick(() => document.getElementById(`night-duration-${choice.minutes}`)?.focus());
}

/** Утром: ретро смены открывается поверх, ревью изменений - как из поповера. */
function openRetro(): void {
  closeNightDialog();
  openRetroDialog(props.tabId);
}

async function openShiftReview(): Promise<void> {
  const current = tab.value;
  const currentState = state.value;
  if (!current || !currentState || reviewBusy.value) return;
  reviewBusy.value = true;
  error.value = null;
  try {
    const scope = await shiftReviewScope(current, currentState);
    if (!scope) {
      error.value = "Нет точки отката для начала смены: изменения смены недоступны";
      return;
    }
    closeNightDialog();
    openChangeReview(scope);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    reviewBusy.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="night-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="night-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="night-dialog-title"
        @click.stop
      >
        <header class="night-header">
          <div class="night-heading">
            <h2 id="night-dialog-title" class="night-title">
              <Icon name="moon" :size="18" />
              Ночная смена
            </h2>
            <p class="night-subtitle" v-tooltip="folderPath">
              Очередь задач из файла «{{ NIGHT_QUEUE_FILE_NAME }}» в папке {{ folderPath }}:
              автопилот выполнит открытые задачи по очереди, с проверками и лимитом расходов.
            </p>
          </div>
          <button
            class="night-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <section v-if="finished && state" class="night-report" aria-label="Отчет смены">
          <p class="night-report-title">{{ autonomyStatusText(state) }}</p>
          <p class="night-report-meta">
            Расход {{ formatUsd(state.spentUsd ?? 0)
            }}<template v-if="(state.budgetUsd ?? 0) > 0"> из {{ formatUsd(state.budgetUsd) }}</template>
            · продолжений: {{ state.turns }}
          </p>
          <p v-if="tasks.length > 0" class="night-report-meta">Очередь сейчас: {{ queueSummary }}</p>
          <div class="night-report-actions">
            <button class="night-button" type="button" @click="openRetro">Ретро смены</button>
            <button
              class="night-button"
              type="button"
              :disabled="reviewBusy"
              v-tooltip="reviewBusy ? 'Собираю изменения смены: дождитесь конца' : 'Показать изменения файлов за смену'"
              @click="openShiftReview"
            >
              Что изменилось за смену
            </button>
          </div>
        </section>
        <p v-else-if="state && active" class="night-state" role="status">
          Смена уже идет: {{ autonomyStatusText(state) }}. Пока она идет, очередь не
          редактируется - агент сам отмечает выполненные задачи.
        </p>
        <p v-else-if="state" class="night-state" role="status">
          Смена на паузе: {{ autonomyStatusText(state) }}. Продолжить или остановить ее можно
          в поповере автопилота в статус-баре.
        </p>

        <label class="night-label" for="night-queue">Очередь задач</label>
        <textarea
          id="night-queue"
          v-model="text"
          class="night-queue"
          rows="8"
          spellcheck="false"
          aria-describedby="night-queue-hint"
          placeholder="- [ ] Починить сборку после переезда настроек&#10;- [ ] Добавить тесты на парсер"
          :disabled="loading || starting || active"
          v-tooltip="
            active
              ? 'Идет ночная смена: очередь не редактируется, пока она активна'
              : loading || starting
                ? 'Дождитесь загрузки или запуска смены'
                : null
          "
        />
        <div class="night-queue-row">
          <span id="night-queue-hint" class="night-hint">
            Строки «- [ ] задача» открытые, «- [x] задача» выполненные. {{ queueSummary
            }}{{ dirty ? " · есть несохраненные правки" : "" }}
          </span>
          <button
            class="night-button"
            type="button"
            :disabled="loading || saving || starting || !dirty || active"
            v-tooltip="
              active
                ? 'Идет ночная смена: сохранять очередь нельзя до ее конца'
                : saving
                  ? 'Сохраняю очередь...'
                  : loading || starting
                    ? 'Дождитесь загрузки или запуска смены'
                    : !dirty
                      ? 'В очереди нет несохраненных изменений'
                      : 'Сохранить очередь в .onto-night.md'
            "
            @click="saveQueue"
          >
            {{ saving ? "Сохраняю…" : "Сохранить очередь" }}
          </button>
        </div>

        <span class="night-label" id="night-duration-label">Сколько работать</span>
        <div
          class="night-durations"
          role="radiogroup"
          aria-labelledby="night-duration-label"
          @keydown="onDurationKeydown"
        >
          <button
            v-for="choice in AUTONOMY_DURATION_CHOICES"
            :id="`night-duration-${choice.minutes}`"
            :key="choice.minutes"
            class="night-chip"
            :class="{ active: duration === choice.minutes }"
            type="button"
            role="radio"
            :aria-checked="duration === choice.minutes"
            :tabindex="duration === choice.minutes ? 0 : -1"
            @click="selectDuration(choice.minutes)"
          >
            {{ choice.label }}
          </button>
        </div>

        <SettingsNumberRow
          id="night-budget"
          title="Лимит расходов смены"
          hint="Остановить автопилот, когда расход дойдет до суммы; 0 - без лимита"
          :value="budget"
          :min="0"
          :max="AUTONOMY_BUDGET_MAX_USD"
          :step="0.5"
          unit="$"
          @change="(value) => (budget = value)"
        />

        <p class="night-hint">Проверки после хода: {{ verifyHint }}. Задача сессии тоже учитывается.</p>
        <p v-if="tabBusy" class="night-notice" role="status">
          Идет ответ: дождитесь конца хода или остановите его, затем запустите смену.
        </p>
        <p v-if="error" class="night-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="night-notice" role="status">{{ notice }}</p>
        <p v-if="confirmClose" class="night-notice" role="alert">
          Есть несохраненные правки очереди.
          <button class="night-inline-button" type="button" @click="closeNightDialog">
            Закрыть без сохранения
          </button>
          <button class="night-inline-button" type="button" @click="confirmClose = false">
            Остаться
          </button>
        </p>

        <div class="night-actions">
          <button
            class="night-button"
            type="button"
            :disabled="starting"
            v-tooltip="starting ? 'Смена запускается: дождитесь конца' : 'Закрыть без запуска'"
            @click="requestClose"
          >
            Отмена
          </button>
          <button
            class="night-button primary"
            type="button"
            v-tooltip="startHint"
            :disabled="!canStart"
            @click="submit"
          >
            {{ starting ? "Запуск…" : "Запустить смену" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.night-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.night-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 560px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.night-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.night-heading {
  min-width: 0;
}

.night-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.night-subtitle {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.night-inline-button {
  margin-left: 6px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.night-inline-button:hover {
  color: var(--text);
  background: var(--hover);
}

.night-close {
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
}

.night-close:hover {
  color: var(--text);
  background: var(--hover);
}

.night-report {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.night-report-title {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.night-report-meta {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.night-report-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.night-state {
  margin: 0;
  color: var(--accent);
  font-size: 12px;
}

.night-label {
  margin-top: 4px;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.night-queue {
  width: 100%;
  box-sizing: border-box;
  min-height: 140px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.night-queue:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.night-queue-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.night-hint {
  margin: 0;
  flex: 1 1 220px;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.night-durations {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.night-chip {
  min-height: 28px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.night-chip:hover {
  color: var(--text);
  background: var(--hover);
}

.night-chip.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.night-notice {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.night-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.night-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.night-button {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.night-button:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.night-button.primary {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.night-button.primary:hover:not(:disabled) {
  filter: brightness(1.08);
}

.night-button:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .night-backdrop {
    align-items: flex-end;
  }

  .night-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .night-title {
    font-size: 18px;
  }

  .night-subtitle,
  .night-hint,
  .night-notice,
  .night-error,
  .night-report-meta,
  .night-state {
    font-size: 13px;
  }

  .night-close {
    width: 42px;
    height: 42px;
  }

  .night-queue {
    font-size: 16px;
  }

  .night-chip {
    min-height: 42px;
    padding: 9px 14px;
    font-size: 14px;
  }

  .night-button {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 14px;
  }

  .night-actions .night-button {
    flex: 1;
  }
}
</style>
