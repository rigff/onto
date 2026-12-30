<script setup lang="ts">
import { computed, ref, useId } from "vue";

import {
  AUTONOMY_DEFAULT_DURATION_MINUTES,
  AUTONOMY_DURATION_CHOICES,
  AUTONOMY_GUARD_HINT,
  AUTONOMY_GUARD_OFF_WARNING,
  AUTONOMY_THRESHOLD_CHOICES,
  globalAutonomySettings,
  type AutonomyLaunchSettings,
} from "../../lib/modules/autonomy-settings";
import {
  PRESET_PERMISSION_MODES,
  clearFolderPreset,
  folderPresetFor,
  saveFolderPreset,
  type FolderPreset,
} from "../../lib/modules/folder-presets";
import { modelCatalog } from "../../lib/modules/models";
import type { PermissionMode } from "../../lib/modules/permission-modes";
import AutopilotAdvancedFields from "../chat/AutopilotAdvancedFields.vue";
import AutopilotBudgetField from "../chat/AutopilotBudgetField.vue";
import AutopilotVerifyFields from "../chat/AutopilotVerifyFields.vue";
import Icon from "../ui/Icon.vue";
import SettingsToggleRow from "./SettingsToggleRow.vue";

/** Редактор пресета папки: модель, режим (включая автопилот), его настройки
 *  и стартовый промпт. Каждое изменение сразу пишется в localStorage. */
const props = defineProps<{ cwd: string }>();
const advancedOpen = ref(false);
const idPrefix = `preset-${useId()}`;

const preset = computed(() => folderPresetFor(props.cwd));

function patch(partial: FolderPreset): void {
  saveFolderPreset(props.cwd, { ...(preset.value ?? {}), ...partial });
}

const MODEL_DEFAULT = "";
const modelChoices = computed(() => {
  const choices = [{ value: MODEL_DEFAULT, label: "по умолчанию" }];
  for (const model of modelCatalog.value) choices.push({ value: model.value, label: model.displayName });
  const current = preset.value?.model;
  if (current && !choices.some((choice) => choice.value === current)) {
    choices.push({ value: current, label: current });
  }
  return choices;
});
const currentModel = computed(() => preset.value?.model ?? MODEL_DEFAULT);

const autopilotEnabled = computed(() => preset.value?.autopilotEnabled === true);
const modeChoices = [
  ...PRESET_PERMISSION_MODES.map((mode) => ({ value: mode.value as string, label: mode.label })),
  { value: "autopilot", label: "Автопилот" },
];
const currentMode = computed(() =>
  autopilotEnabled.value ? "autopilot" : (preset.value?.permissionMode ?? "default"),
);

function chooseModel(value: string): void {
  patch({ model: value || undefined });
}

function chooseMode(value: string): void {
  if (value === "autopilot") {
    patch({ autopilotEnabled: true });
    return;
  }
  patch({
    autopilotEnabled: undefined,
    permissionMode: value === "default" ? undefined : (value as PermissionMode),
  });
}

const autonomySettings = computed<AutonomyLaunchSettings>({
  get: () => ({ ...globalAutonomySettings(), ...(preset.value?.autonomy ?? {}) }),
  set: (value) => patch({ autonomy: value }),
});
const hasAutonomy = computed(() => Boolean(preset.value?.autonomy));

function chooseThreshold(value: number): void {
  autonomySettings.value = { ...autonomySettings.value, thresholdPercent: value };
}

function setGuard(value: boolean): void {
  autonomySettings.value = { ...autonomySettings.value, guardEnabled: value };
}

function resetAutonomy(): void {
  patch({ autonomy: undefined });
}

const currentDuration = computed(
  () => preset.value?.autopilotDurationMinutes ?? AUTONOMY_DEFAULT_DURATION_MINUTES,
);

function chooseDuration(minutes: number): void {
  patch({ autopilotDurationMinutes: minutes });
}

const starterPrompt = computed(() => preset.value?.starterPrompt ?? "");

function onStarterPrompt(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  patch({ starterPrompt: event.target.value });
}

function clearPreset(): void {
  clearFolderPreset(props.cwd);
}
</script>

<template>
  <div class="preset-editor">
    <div class="field">
      <span :id="`${idPrefix}-model`" class="field-label">Модель</span>
      <div class="chip-row" role="group" :aria-labelledby="`${idPrefix}-model`">
        <button
          v-for="choice in modelChoices"
          :key="choice.value"
          class="chip"
          :class="{ active: currentModel === choice.value }"
          :aria-pressed="currentModel === choice.value"
          @click="chooseModel(choice.value)"
        >
          {{ choice.label }}
        </button>
      </div>
    </div>

    <div class="field">
      <span :id="`${idPrefix}-mode`" class="field-label">Режим</span>
      <div class="chip-row" role="group" :aria-labelledby="`${idPrefix}-mode`">
        <button
          v-for="mode in modeChoices"
          :key="mode.value"
          class="chip"
          :class="{ active: currentMode === mode.value }"
          :aria-pressed="currentMode === mode.value"
          @click="chooseMode(mode.value)"
        >
          {{ mode.label }}
        </button>
      </div>
    </div>

    <template v-if="autopilotEnabled">
      <div class="risk" role="note">
        <Icon class="risk-icon" name="alert" :size="14" />
        <p class="risk-text">
          При создании сессии сразу запустится автопилот: включится режим «без подтверждений»,
          агент выполнит задачу и продолжит работу до конца времени. Настройки и задача ниже.
        </p>
      </div>

      <div class="field">
        <div class="autonomy-row">
          <span class="field-label">Автопилот</span>
          <button v-if="hasAutonomy" class="reset-link" @click="resetAutonomy">Сбросить к общим</button>
        </div>
        <div class="autonomy-row">
          <span :id="`${idPrefix}-threshold`" class="sub-label">Сжимать контекст при</span>
          <div class="chip-row" role="group" :aria-labelledby="`${idPrefix}-threshold`">
            <button
              v-for="choice in AUTONOMY_THRESHOLD_CHOICES"
              :key="choice"
              class="chip"
              :class="{ active: autonomySettings.thresholdPercent === choice }"
              :aria-pressed="autonomySettings.thresholdPercent === choice"
              @click="chooseThreshold(choice)"
            >
              {{ choice }}%
            </button>
          </div>
        </div>
        <span :id="`${idPrefix}-duration`" class="sub-label">Сколько работать</span>
        <div class="chip-row" role="group" :aria-labelledby="`${idPrefix}-duration`">
          <button
            v-for="choice in AUTONOMY_DURATION_CHOICES"
            :key="choice.minutes"
            class="chip"
            :class="{ active: currentDuration === choice.minutes }"
            :aria-pressed="currentDuration === choice.minutes"
            @click="chooseDuration(choice.minutes)"
          >
            {{ choice.label }}
          </button>
        </div>
        <SettingsToggleRow
          title="Правила безопасности"
          :hint="AUTONOMY_GUARD_HINT"
          :checked="autonomySettings.guardEnabled"
          @change="setGuard"
        />
        <p v-if="!autonomySettings.guardEnabled" class="guard-warning" role="alert">
          {{ AUTONOMY_GUARD_OFF_WARNING }}
        </p>
        <AutopilotVerifyFields v-model="autonomySettings" :id-prefix="`${idPrefix}-autopilot`" />
        <AutopilotBudgetField v-model="autonomySettings" :id-prefix="`${idPrefix}-autopilot`" />
        <button
          class="advanced-toggle"
          :aria-expanded="advancedOpen"
          :aria-controls="`${idPrefix}-advanced`"
          @click="advancedOpen = !advancedOpen"
        >
          <Icon name="chevron" :size="12" :rotate="advancedOpen ? 90 : 0" />
          <span>Дополнительно</span>
          <span class="advanced-note">ошибки API, паузы, тексты</span>
        </button>
        <Transition name="fold">
          <div v-if="advancedOpen" :id="`${idPrefix}-advanced`" class="fold">
            <div class="fold-inner advanced-inner">
              <AutopilotAdvancedFields v-model="autonomySettings" :id-prefix="idPrefix" />
            </div>
          </div>
        </Transition>
      </div>
    </template>

    <label class="field" :for="`${idPrefix}-prompt`">
      <span class="field-label">{{ autopilotEnabled ? "Задача автопилота" : "Стартовый промпт" }}</span>
      <textarea
        :id="`${idPrefix}-prompt`"
        class="prompt-input"
        rows="3"
        :value="starterPrompt"
        :placeholder="
          autopilotEnabled
            ? 'Например: работай по файлу плана и делай задачи по очереди'
            : 'Например: прочитай README и предложи план'
        "
        @change="onStarterPrompt"
      />
      <span class="field-hint">
        {{
          autopilotEnabled
            ? "Уйдет агенту первой задачей при запуске автопилота; без задачи откроется диалог запуска"
            : "Подставится в поле ввода новой сессии; можно дополнить перед отправкой"
        }}
      </span>
    </label>

    <div class="editor-foot">
      <span class="auto-hint">Изменения сохраняются в пресет папки сразу</span>
      <button v-if="preset" class="clear" @click="clearPreset">Очистить пресет</button>
    </div>
  </div>
</template>

<style scoped>
.preset-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-label {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.sub-label {
  color: var(--text-dim);
  font-size: 12px;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.chip {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.chip:hover {
  color: var(--text);
  background: var(--hover);
}

.chip.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.risk {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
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

.autonomy-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.reset-link {
  margin-left: auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 12px;
}

.reset-link:hover {
  text-decoration: underline;
}

.guard-warning {
  margin: 0;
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

.advanced-inner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 2px;
}

.prompt-input {
  min-height: 72px;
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

.prompt-input::placeholder {
  color: var(--text-faint);
}

.prompt-input:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.field-hint {
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.35;
}

.editor-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.auto-hint {
  color: var(--text-faint);
  font-size: 12px;
}

.clear {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.clear:hover {
  color: var(--danger);
  border-color: var(--danger);
  background: var(--danger-soft);
}

@media (max-width: 720px) {
  .field-label,
  .sub-label {
    font-size: 13px;
  }

  .chip {
    min-height: 42px;
    padding: 9px 12px;
    font-size: 14px;
  }

  .reset-link,
  .clear,
  .advanced-toggle {
    min-height: 42px;
    font-size: 13px;
  }

  .risk-text {
    font-size: 13px;
  }

  .prompt-input {
    font-size: 16px;
  }

  .field-hint,
  .auto-hint {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .chip,
  .clear {
    transition: none;
  }
}
</style>
