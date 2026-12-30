<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import {
  autonomyStatusText,
  closeAutopilotDialog,
  formatAutonomyEnd,
  formatAutonomyRemaining,
  formatUsd,
  openAutopilotDialog,
} from "../../lib/modules/autonomy";
import { AUTONOMY_EXTEND_MINUTES } from "../../lib/modules/autonomy-settings";
import { shiftReviewScope } from "../../lib/modules/change-review";
import { openChangeReview } from "../../lib/modules/change-review-dialog";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { closeRetroDialog, openRetroDialog } from "../../lib/modules/retro-dialog";
import { extendAutopilot, resumeAutopilot } from "../../lib/modules/session-manager";
import type { AutonomyState } from "../../lib/types";
import { autonomyControl } from "../../lib/api/autonomy";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab; state: AutonomyState }>();

const isActive = computed(() => props.state.status === "active");
const isPaused = computed(() => props.state.status === "paused");
const isFinished = computed(() => props.state.status === "finished");
const retrying = computed(() => isActive.value && props.state.failures > 0);

const now = ref(Date.now());
let ticker: number | undefined;
onMounted(() => {
  ticker = window.setInterval(() => {
    now.value = Date.now();
  }, 15000);
});
onBeforeUnmount(() => window.clearInterval(ticker));

const remaining = computed(() => formatAutonomyRemaining(props.state.endAt - now.value));
const endLabel = computed(() => formatAutonomyEnd(props.state.endAt, now.value));
const spentLabel = computed(() => {
  const spent = formatUsd(props.state.spentUsd ?? 0);
  const budget = props.state.budgetUsd ?? 0;
  return budget > 0 ? `${spent} из ${formatUsd(budget)}` : spent;
});
/** Бюджет смены исчерпан: бэкенд откажет и в продлении, и в продолжении. */
const budgetExhausted = computed(
  () => (props.state.budgetUsd ?? 0) > 0 && (props.state.spentUsd ?? 0) >= (props.state.budgetUsd ?? 0),
);
const instructionText = computed(() => props.state.instruction.trim() || "Продолжать текущую работу");

const chipLabel = computed(() => {
  if (props.state.status === "active") {
    if (props.state.verifyRunning) return "Автопилот · проверяю";
    return retrying.value
      ? `Автопилот · повтор, ${remaining.value}`
      : `Автопилот · ${remaining.value}`;
  }
  if (props.state.status === "paused") return "Автопилот на паузе";
  return "Автопилот завершен";
});

/** Короткая подпись для телефона: статус не передается одним цветом. */
const shortStatus = computed(() => {
  if (isActive.value && props.state.verifyRunning) return "проверяю";
  if (retrying.value) return "повтор";
  if (isPaused.value) return "пауза";
  if (isFinished.value) return "готово";
  return "";
});

const chipTitle = computed(() => `Автопилот: ${autonomyStatusText(props.state)} · ${endLabel.value}`);

const open = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);
const confirmStop = ref(false);
const chipElement = ref<HTMLElement | null>(null);
const popoverElement = ref<HTMLElement | null>(null);
// Поповер - модальный диалог: Tab ходит по его кнопкам, а не уходит под него.
useFocusTrap(popoverElement, { active: open });

// Открытый поповер - верхний оверлей: Esc закрывает его, а не прерывает ход.
let disposeOverlay: (() => void) | null = null;
watch(open, async (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  confirmStop.value = false;
  error.value = null;
  if (value) {
    disposeOverlay = registerOverlay(() => {
      open.value = false;
    });
    await nextTick();
    popoverElement.value?.querySelector<HTMLElement>(".auto-action:not(:disabled)")?.focus();
  } else {
    chipElement.value?.focus();
  }
});
onBeforeUnmount(() => disposeOverlay?.());

async function run(action: "pause" | "stop"): Promise<void> {
  if (busy.value) return;
  if (action === "stop" && !isFinished.value && !confirmStop.value) {
    confirmStop.value = true;
    return;
  }
  busy.value = true;
  error.value = null;
  try {
    await autonomyControl(props.tab.id, action);
    open.value = false;
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = false;
  }
}

async function onExtend(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    await extendAutopilot(props.tab.id, AUTONOMY_EXTEND_MINUTES);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = false;
  }
}

async function onResume(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    await resumeAutopilot(props.tab.id);
    open.value = false;
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = false;
  }
}

function openNewRun(): void {
  open.value = false;
  closeAutopilotDialog();
  openAutopilotDialog(props.tab.id);
}

/** Ретро смены: длительность, расход, ошибки и повторы из переписки. */
function openRetro(): void {
  open.value = false;
  closeRetroDialog();
  openRetroDialog(props.tab.id);
}

const reviewBusy = ref(false);

/** Ревью смены: diff от снимка до начала смены до текущего состояния папки. */
async function openShiftChanges(): Promise<void> {
  if (reviewBusy.value) return;
  reviewBusy.value = true;
  error.value = null;
  try {
    const scope = await shiftReviewScope(props.tab, props.state);
    if (!scope) {
      error.value = "Нет точки отката для начала смены: изменения смены недоступны";
      return;
    }
    open.value = false;
    openChangeReview(scope);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    reviewBusy.value = false;
  }
}
</script>

<template>
  <div class="autopilot">
    <button
      ref="chipElement"
      class="auto-toggle"
      :class="{ active: isActive, paused: isPaused, finished: isFinished, retry: retrying, open }"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="chipTitle"
      v-tooltip="chipTitle"
      @click="open = !open"
    >
      <Icon name="autopilot" :size="13" />
      <span class="auto-label">{{ chipLabel }}</span>
      <span v-if="shortStatus" class="auto-short" aria-hidden="true">{{ shortStatus }}</span>
    </button>
    <Transition name="auto-fade">
      <div v-if="open" class="auto-backdrop" @click="open = false" />
    </Transition>
    <Transition name="auto-pop">
      <div
        v-if="open"
        ref="popoverElement"
        class="auto-popover"
        role="dialog"
        aria-label="Автопилот"
      >
        <div class="popover-header">
          <span class="popover-title">Автопилот</span>
          <span class="popover-status" :class="{ retry: retrying, paused: isPaused }">
            {{ autonomyStatusText(state) }}
          </span>
        </div>
        <p class="auto-task" v-tooltip="instructionText">{{ instructionText }}</p>
        <dl class="auto-facts">
          <div class="fact">
            <dt>Время</dt>
            <dd>
              {{ endLabel }}<template v-if="!isFinished"> · осталось {{ remaining }}</template>
            </dd>
          </div>
          <div class="fact">
            <dt>Расход</dt>
            <dd>{{ spentLabel }}</dd>
          </div>
          <div class="fact">
            <dt>Продолжений</dt>
            <dd>{{ state.turns }}</dd>
          </div>
          <div class="fact">
            <dt>Сжатий контекста</dt>
            <dd>{{ state.compactions }}</dd>
          </div>
          <div v-if="state.failures > 0" class="fact">
            <dt>Ошибок API подряд</dt>
            <dd>{{ state.failures }}</dd>
          </div>
          <div class="fact">
            <dt>Контекст</dt>
            <dd>сжатие при {{ state.contextThreshold }}%</dd>
          </div>
          <div class="fact">
            <dt>Правила</dt>
            <dd>{{ state.guardEnabled ? "безопасность включена" : "выключены" }}</dd>
          </div>
        </dl>
        <p v-if="budgetExhausted" class="auto-note">
          Бюджет смены исчерпан: продолжить или продлить ее нельзя, только новая смена.
        </p>
        <p v-if="error" class="auto-error" role="alert">{{ error }}</p>
        <div class="auto-actions">
          <button
            class="auto-action auto-review"
            :disabled="busy || reviewBusy"
            v-tooltip="busy || reviewBusy ? 'Дождитесь конца операции' : 'Показать изменения файлов за смену'"
            @click="openShiftChanges"
          >
            <Icon class="row-icon" name="file" :size="12" />
            <span>Что изменилось за смену</span>
          </button>
          <button
            class="auto-action auto-review"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Открыть ретро смены: что сделано и сколько стоило'"
            @click="openRetro"
          >
            <Icon class="row-icon" name="clock" :size="12" />
            <span>Ретро смены</span>
          </button>
          <button
            v-if="isActive"
            class="auto-action primary"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Поставить автопилот на паузу'"
            @click="run('pause')"
          >
            Пауза
          </button>
          <button
            v-if="isPaused && !budgetExhausted"
            class="auto-action primary"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Продолжить смену автопилота'"
            @click="onResume"
          >
            Продолжить
          </button>
          <button
            v-if="!budgetExhausted"
            class="auto-action"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : `Продлить смену на ${AUTONOMY_EXTEND_MINUTES / 60} ч`"
            @click="onExtend"
          >
            Продлить на {{ AUTONOMY_EXTEND_MINUTES / 60 }} ч
          </button>
          <button
            v-if="!isActive"
            class="auto-action"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Открыть диалог запуска новой смены'"
            @click="openNewRun"
          >
            Запустить заново…
          </button>
          <button
            v-if="!isFinished"
            class="auto-action danger"
            :class="{ confirm: confirmStop }"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : confirmStop ? 'Нажмите еще раз для подтверждения' : 'Остановить автопилот'"
            @click="run('stop')"
          >
            {{ confirmStop ? "Точно остановить?" : "Остановить" }}
          </button>
          <button
            v-else
            class="auto-action danger"
            :disabled="busy"
            v-tooltip="busy ? 'Дождитесь конца операции' : 'Убрать чип завершенного автопилота'"
            @click="run('stop')"
          >
            Убрать
          </button>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.autopilot {
  position: relative;
  display: inline-flex;
}

.auto-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.auto-toggle:active {
  transform: scale(0.94);
}

.auto-toggle:hover,
.auto-toggle.open {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.auto-toggle.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

/* Пауза и повтор: янтарные рамка и фон, текст читаемый (янтарный на
   мягком фоне не дотягивает до контраста), иконка остается янтарной. */
.auto-toggle.active.retry,
.auto-toggle.paused {
  color: var(--text);
  background: var(--warning-soft);
  border-color: color-mix(in srgb, var(--warning) 35%, transparent);
}

.auto-toggle.active.retry svg,
.auto-toggle.paused svg {
  color: var(--warning);
}

.auto-toggle.finished {
  color: var(--text-faint);
}

.auto-label {
  line-height: 1;
}

.auto-short {
  display: none;
}

.auto-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

.auto-popover {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 41;
  width: min(320px, calc(var(--viewport-w, 100vw) - 24px));
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  transform-origin: bottom right;
}

.auto-pop-enter-active,
.auto-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.auto-pop-enter-from,
.auto-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}

.auto-fade-enter-active,
.auto-fade-leave-active {
  transition: opacity 0.15s ease;
}

.auto-fade-enter-from,
.auto-fade-leave-to {
  opacity: 0;
}

.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.popover-title {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.popover-status {
  color: var(--accent);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.popover-status.paused,
.popover-status.retry {
  color: var(--warning);
}

.auto-task {
  margin: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.35;
  word-break: break-word;
}

.auto-facts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
}

.fact {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}

.fact dt {
  flex-shrink: 0;
  color: var(--text-faint);
}

.fact dd {
  margin: 0;
  color: var(--text-dim);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.auto-note {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.auto-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.auto-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.auto-action {
  flex: 1 1 auto;
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition: color 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.auto-action:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.auto-review {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}

.auto-action.primary {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.auto-action.danger:hover:not(:disabled),
.auto-action.danger.confirm {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

.auto-action:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .auto-toggle {
    min-width: 42px;
    min-height: 42px;
    padding: 9px 10px;
    gap: 5px;
  }

  .auto-toggle svg {
    width: 16px;
    height: 16px;
  }

  .auto-label {
    display: none;
  }

  .auto-short {
    display: inline;
    font-size: 11px;
    line-height: 1;
  }

  /* Поповер у чипа ближе к середине полосы: фиксируем у нижнего края. */
  .auto-popover {
    position: fixed;
    left: 12px;
    right: 12px;
    bottom: 54px;
    width: auto;
    max-height: min(calc(var(--viewport-h, 100vh) * 70 / 100), 480px);
    overflow-y: auto;
    transform-origin: bottom center;
  }

  .auto-action {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .fact,
  .auto-task,
  .auto-note {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .auto-toggle:active {
    transform: none;
  }

  .auto-pop-enter-from,
  .auto-pop-leave-to {
    transform: none;
  }
}
</style>
