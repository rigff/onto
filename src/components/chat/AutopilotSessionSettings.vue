<script setup lang="ts">
import { ref } from "vue";

import {
  AUTONOMY_GUARD_HINT,
  AUTONOMY_GUARD_OFF_WARNING,
  AUTONOMY_THRESHOLD_CHOICES,
  type AutonomyLaunchSettings,
} from "../../lib/modules/autonomy-settings";
import Icon from "../ui/Icon.vue";
import SettingsToggleRow from "../settings/SettingsToggleRow.vue";
import AutopilotAdvancedFields from "./AutopilotAdvancedFields.vue";
import AutopilotBudgetField from "./AutopilotBudgetField.vue";
import AutopilotVerifyFields from "./AutopilotVerifyFields.vue";

/** Настройки сессии в диалоге запуска: предупреждение о режиме, порог
 *  сжатия, правила безопасности и скрытые под «Дополнительно» параметры. */
const settings = defineModel<AutonomyLaunchSettings>({ required: true });
defineProps<{ hasOverrides: boolean }>();
const emit = defineEmits<{ reset: []; openSettings: [] }>();

const advancedOpen = ref(false);

function chooseThreshold(value: number): void {
  settings.value = { ...settings.value, thresholdPercent: value };
}

function setGuard(value: boolean): void {
  settings.value = { ...settings.value, guardEnabled: value };
}
</script>

<template>
  <section class="session-settings" aria-label="Настройки сессии">
    <div class="risk" role="note">
      <Icon name="alert" :size="14" class="risk-icon" />
      <p class="risk-text">
        Включится режим «без подтверждений»: агент выполняет команды и правки сам. Процесс
        сессии перезапустится с сохранением истории. После паузы или окончания автопилота
        вернется прежний режим.
      </p>
    </div>

    <div class="threshold-row">
      <span id="autopilot-dialog-threshold" class="field-label">Порог сжатия контекста</span>
      <div
        class="threshold-chips"
        role="group"
        aria-labelledby="autopilot-dialog-threshold"
      >
        <button
          v-for="choice in AUTONOMY_THRESHOLD_CHOICES"
          :key="choice"
          class="threshold-chip"
          :class="{ active: settings.thresholdPercent === choice }"
          :aria-pressed="settings.thresholdPercent === choice"
          @click="chooseThreshold(choice)"
        >
          {{ choice }}%
        </button>
      </div>
    </div>

    <SettingsToggleRow
      title="Правила безопасности"
      :hint="AUTONOMY_GUARD_HINT"
      :checked="settings.guardEnabled"
      @change="setGuard"
    />
    <p v-if="!settings.guardEnabled" class="risk-off" role="alert">
      {{ AUTONOMY_GUARD_OFF_WARNING }}
    </p>

    <AutopilotVerifyFields v-model="settings" id-prefix="autopilot-session" />
    <AutopilotBudgetField v-model="settings" id-prefix="autopilot-session" />

    <button
      class="advanced-toggle"
      :aria-expanded="advancedOpen"
      aria-controls="autopilot-dialog-advanced"
      @click="advancedOpen = !advancedOpen"
    >
      <Icon name="chevron" :size="12" :rotate="advancedOpen ? 90 : 0" />
      <span>Дополнительно</span>
      <span class="advanced-note">ошибки API, паузы, тексты</span>
    </button>
    <Transition name="fold">
      <div v-if="advancedOpen" class="advanced-fold fold">
        <div class="fold-inner">
          <AutopilotAdvancedFields id="autopilot-dialog-advanced" v-model="settings" />
        </div>
      </div>
    </Transition>

    <div class="scope-row">
      <span class="scope-hint">Действует только на эту сессию</span>
      <span class="scope-actions">
        <button v-if="hasOverrides" class="scope-link" @click="emit('reset')">
          Сбросить к общим
        </button>
        <button class="scope-link" @click="emit('openSettings')">Общие настройки…</button>
      </span>
    </div>
  </section>
</template>

<style scoped>
.session-settings {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}

.risk {
  display: flex;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--warning-soft);
}

.risk-icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--warning);
}

.risk-text {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.threshold-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.field-label {
  color: var(--text);
  font-size: 13px;
}

.threshold-chips {
  display: flex;
  flex-shrink: 0;
  gap: 4px;
}

.threshold-chip {
  min-width: 44px;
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

.risk-off {
  margin: -2px 0 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
}

.advanced-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 4px 2px;
  border: none;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.advanced-toggle:hover {
  color: var(--text);
}

.advanced-note {
  color: var(--text-faint);
  font-weight: 400;
}

.scope-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.scope-hint {
  color: var(--text-faint);
  font-size: 11px;
}

.scope-actions {
  display: inline-flex;
  gap: 10px;
}

.scope-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 11px;
}

.scope-link:hover {
  text-decoration: underline;
}

@media (max-width: 720px) {
  .risk-text,
  .risk-off {
    font-size: 13px;
  }

  .threshold-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .field-label {
    font-size: 14px;
  }

  .threshold-chip {
    min-height: 42px;
    min-width: 52px;
    padding: 9px 10px;
    font-size: 14px;
  }

  .advanced-toggle {
    min-height: 42px;
    font-size: 13px;
  }

  .scope-link {
    min-height: 42px;
    padding: 8px 0;
    font-size: 13px;
  }

  .scope-hint {
    font-size: 12px;
  }
}
</style>
