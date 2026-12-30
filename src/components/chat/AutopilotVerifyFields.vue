<script setup lang="ts">
import type { AutonomyLaunchSettings } from "../../lib/modules/autonomy-settings";
import {
  formatVerifyCommands,
  parseVerifyCommands,
  VERIFY_COMMANDS_LIMIT,
} from "../../lib/modules/verify-gates";
import SettingsNumberRow from "../settings/SettingsNumberRow.vue";

/** Проверки после хода (B3): команды в папке сессии и число попыток
 *  исправления. idPrefix разделяет id полей в диалоге и пресете папки. */
const props = withDefaults(defineProps<{ idPrefix?: string }>(), { idPrefix: "dialog-verify" });
const settings = defineModel<AutonomyLaunchSettings>({ required: true });

function onCommandsChange(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  const commands = parseVerifyCommands(event.target.value);
  settings.value = { ...settings.value, verifyCommands: commands };
  // Поле показывает очищенный список: пустые строки и дубли не копятся.
  event.target.value = formatVerifyCommands(commands);
}

function setAttempts(value: number): void {
  settings.value = { ...settings.value, verifyMaxAttempts: value };
}
</script>

<template>
  <div class="verify-fields">
    <div class="verify-field">
      <label class="verify-label" :for="`${props.idPrefix}-verify-commands`">
        Проверки после хода
      </label>
      <span :id="`${props.idPrefix}-verify-hint`" class="verify-hint">
        По одной команде в строке (до {{ VERIFY_COMMANDS_LIMIT }}), выполняются в папке сессии
        после каждого хода. Упавшую проверку Onto вернет агенту на исправление. Пусто - без
        проверок.
      </span>
      <textarea
        :id="`${props.idPrefix}-verify-commands`"
        class="verify-input"
        rows="2"
        spellcheck="false"
        placeholder="npm run typecheck"
        :value="formatVerifyCommands(settings.verifyCommands)"
        :aria-describedby="`${props.idPrefix}-verify-hint`"
        @change="onCommandsChange"
      />
    </div>
    <SettingsNumberRow
      :id="`${props.idPrefix}-verify-attempts`"
      title="Попыток исправления"
      hint="Сколько раз вернуть агенту упавшую проверку, потом автопилот встанет на паузу"
      :value="settings.verifyMaxAttempts"
      :min="1"
      :max="5"
      @change="setAttempts"
    />
  </div>
</template>

<style scoped>
.verify-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.verify-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.verify-label {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.verify-hint {
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.verify-input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
}

.verify-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.verify-input::placeholder {
  color: var(--text-faint);
}

@media (max-width: 720px) {
  .verify-input {
    font-size: 16px;
  }
}
</style>
