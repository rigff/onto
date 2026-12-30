<script setup lang="ts">
import {
  AUTONOMY_DEFAULTS,
  AUTONOMY_BUDGET_MAX_USD,
  autonomyAfterCompactText,
  autonomyBudgetUsd,
  autonomyContinueDelaySeconds,
  autonomyContinueText,
  autonomyGuardEnabled,
  autonomyMaxFailures,
  autonomyRetryBaseSeconds,
  autonomyRetryMaxSeconds,
  autonomyThresholdPercent,
  autonomyVerifyCommands,
  autonomyVerifyMaxAttempts,
  setAutonomyAfterCompactText,
  setAutonomyBudgetUsd,
  setAutonomyContinueDelaySeconds,
  setAutonomyContinueText,
  setAutonomyGuardEnabled,
  setAutonomyMaxFailures,
  setAutonomyRetryBaseSeconds,
  setAutonomyRetryMaxSeconds,
  setAutonomyThreshold,
  setAutonomyVerifyCommands,
  setAutonomyVerifyMaxAttempts,
} from "../../lib/modules/autonomy-settings";
import { formatVerifyCommands, parseVerifyCommands } from "../../lib/modules/verify-gates";
import SettingsNumberRow from "./SettingsNumberRow.vue";
import SettingsToggleRow from "./SettingsToggleRow.vue";

const THRESHOLD_CHOICES = [70, 80, 85, 90] as const;
const GUARD_HINT =
  "Запрет git push, смены remote, gh, сборки release и разрушительных git-команд";

/** Пустой текст возвращает значение по умолчанию; поле показывает его же. */
function onContinueText(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  setAutonomyContinueText(event.target.value);
  event.target.value = autonomyContinueText.value;
}

function onAfterCompactText(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  setAutonomyAfterCompactText(event.target.value);
  event.target.value = autonomyAfterCompactText.value;
}

/** Поле команд проверок: показывает очищенный список (без пустых и дублей). */
function onVerifyCommands(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  setAutonomyVerifyCommands(parseVerifyCommands(event.target.value));
  event.target.value = formatVerifyCommands(autonomyVerifyCommands.value);
}
</script>

<template>
  <section class="autopilot-section">
    <h2 class="section-title">Автопилот</h2>
    <p class="section-hint">
      Общие значения по умолчанию: в диалоге запуска автопилота (режим «Автопилот» в
      меню режимов) их можно переопределить для конкретной сессии
    </p>

    <div class="threshold-row">
      <span class="threshold-label" id="autopilot-threshold-label">Сжимать контекст при</span>
      <div class="threshold-chips" role="group" aria-labelledby="autopilot-threshold-label">
        <button
          v-for="choice in THRESHOLD_CHOICES"
          :key="choice"
          class="threshold-chip"
          :class="{ active: autonomyThresholdPercent === choice }"
          :aria-pressed="autonomyThresholdPercent === choice"
          @click="setAutonomyThreshold(choice)"
        >
          {{ choice }}%
        </button>
      </div>
    </div>

    <SettingsToggleRow
      title="Правила безопасности"
      :hint="GUARD_HINT"
      :checked="autonomyGuardEnabled"
      @change="setAutonomyGuardEnabled"
    />
    <div class="text-field">
      <label class="text-label" for="autonomy-verify-commands">Проверки после хода</label>
      <span class="text-hint">
        По одной команде в строке, выполняются в папке сессии после каждого хода; упавшую
        проверку автопилот вернет агенту на исправление. Пусто - без проверок
      </span>
      <textarea
        id="autonomy-verify-commands"
        class="text-input"
        rows="2"
        spellcheck="false"
        placeholder="npm run typecheck"
        :value="formatVerifyCommands(autonomyVerifyCommands)"
        @change="onVerifyCommands"
      />
    </div>
    <SettingsNumberRow
      id="autonomy-verify-attempts"
      title="Попыток исправления"
      hint="Сколько раз вернуть агенту упавшую проверку, потом автопилот встанет на паузу"
      :value="autonomyVerifyMaxAttempts"
      :min="1"
      :max="5"
      @change="setAutonomyVerifyMaxAttempts"
    />
    <SettingsNumberRow
      id="autonomy-budget"
      title="Лимит расходов смены"
      hint="Остановить автопилот, когда расход за смену дойдет до суммы; 0 - без лимита"
      :value="autonomyBudgetUsd"
      :min="0"
      :max="AUTONOMY_BUDGET_MAX_USD"
      :step="0.5"
      unit="$"
      @change="setAutonomyBudgetUsd"
    />
    <SettingsNumberRow
      id="autonomy-max-failures"
      title="Ошибок API до паузы"
      hint="Сколько ошибок подряд терпеть перед остановкой"
      :value="autonomyMaxFailures"
      :min="1"
      :max="50"
      @change="setAutonomyMaxFailures"
    />
    <SettingsNumberRow
      id="autonomy-continue-delay"
      title="Пауза перед продолжением"
      hint="Задержка между ответом агента и следующим ходом"
      :value="autonomyContinueDelaySeconds"
      :min="0"
      :max="60"
      :step="0.5"
      unit="с"
      @change="setAutonomyContinueDelaySeconds"
    />
    <SettingsNumberRow
      id="autonomy-retry-base"
      title="Первая пауза после ошибки"
      hint="Повтор после ошибки API, дальше пауза удваивается"
      :value="autonomyRetryBaseSeconds"
      :min="5"
      :max="600"
      unit="с"
      @change="setAutonomyRetryBaseSeconds"
    />
    <SettingsNumberRow
      id="autonomy-retry-max"
      title="Потолок паузы после ошибки"
      :value="autonomyRetryMaxSeconds"
      :min="30"
      :max="3600"
      unit="с"
      @change="setAutonomyRetryMaxSeconds"
    />

    <div class="text-field">
      <label class="text-label" for="autonomy-continue-text">Текст продолжения</label>
      <span class="text-hint">
        Уходит агенту после каждого ответа; по этому началу лента рисует чип «Автопилот»
      </span>
      <textarea
        id="autonomy-continue-text"
        class="text-input"
        rows="3"
        :value="autonomyContinueText"
        @change="onContinueText"
      />
      <button
        v-if="autonomyContinueText !== AUTONOMY_DEFAULTS.continueText"
        class="reset"
        @click="setAutonomyContinueText(AUTONOMY_DEFAULTS.continueText)"
      >
        Сбросить текст
      </button>
    </div>

    <div class="text-field">
      <label class="text-label" for="autonomy-after-compact-text">
        Текст после сжатия контекста
      </label>
      <span class="text-hint">Напоминает проверить незакоммиченные правки после /compact</span>
      <textarea
        id="autonomy-after-compact-text"
        class="text-input"
        rows="3"
        :value="autonomyAfterCompactText"
        @change="onAfterCompactText"
      />
      <button
        v-if="autonomyAfterCompactText !== AUTONOMY_DEFAULTS.afterCompactText"
        class="reset"
        @click="setAutonomyAfterCompactText(AUTONOMY_DEFAULTS.afterCompactText)"
      >
        Сбросить текст
      </button>
    </div>
  </section>
</template>

<style scoped>
.autopilot-section {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint {
  margin: -6px 0 0;
  font-size: 12px;
  color: var(--text-dim);
  line-height: 1.45;
}

.threshold-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.threshold-label {
  font-size: 13px;
  color: var(--text);
}

.threshold-chips {
  display: flex;
  gap: 4px;
}

.threshold-chip {
  min-width: 48px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  transition: color 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.threshold-chip:hover {
  color: var(--text);
  background: var(--hover);
}

.threshold-chip.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.text-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.text-label {
  font-size: 13px;
  color: var(--text);
}

.text-hint {
  font-size: 12px;
  color: var(--text-dim);
  line-height: 1.35;
}

.text-input {
  margin-top: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
}

.text-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.reset {
  align-self: flex-start;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 11px;
}

.reset:hover {
  color: var(--text);
  background: var(--hover);
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint,
  .text-label {
    font-size: 14px;
  }

  .threshold-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .threshold-chip {
    min-height: 42px;
    min-width: 56px;
    padding: 9px 12px;
    font-size: 14px;
  }

  .text-input {
    font-size: 16px;
  }

  .reset {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }
}
</style>
