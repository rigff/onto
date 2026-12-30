<script setup lang="ts">
import type { AutonomyLaunchSettings } from "../../lib/modules/autonomy-settings";
import SettingsNumberRow from "../settings/SettingsNumberRow.vue";

/** Лимит расходов смены (B13): сумма, после которой автопилот завершает
 *  работу сам. 0 - без лимита. idPrefix разделяет id в диалоге и пресете. */
const props = withDefaults(defineProps<{ idPrefix?: string }>(), {
  idPrefix: "autopilot-budget",
});
const settings = defineModel<AutonomyLaunchSettings>({ required: true });
</script>

<template>
  <SettingsNumberRow
    :id="`${props.idPrefix}-budget`"
    title="Лимит расходов смены"
    hint="Остановить автопилот, когда расход за смену дойдет до суммы; 0 - без лимита"
    :value="settings.budgetUsd"
    :min="0"
    :max="100000"
    :step="0.5"
    unit="$"
    @change="(value) => (settings = { ...settings, budgetUsd: value })"
  />
</template>
