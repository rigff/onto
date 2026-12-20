<script setup lang="ts">
import { computed } from "vue";

import {
  activityCollapseMode,
  activitySummaryStyle,
  setActivityCollapseMode,
  setActivitySummaryStyle,
  type ActivityCollapseMode,
  type ActivitySummaryStyle,
} from "../../lib/modules/chat-activity";

const SUMMARY_OPTIONS: { value: ActivitySummaryStyle; label: string; hint: string }[] = [
  { value: "summary", label: "Сводка", hint: "Состав инструментов и итоги, как у группы вызовов" },
  { value: "cli", label: "Как в CLI", hint: "Одна строка: ✻ Работал 1м 34с · 3 шага" },
  { value: "minimal", label: "Кратко", hint: "Только «Скрыто N элементов · время»" },
];

const COLLAPSE_OPTIONS: { value: ActivityCollapseMode; label: string; hint: string }[] = [
  {
    value: "except-tail",
    label: "Все, кроме текущей работы",
    hint: "Группа сворачивается, как только после нее появился текст или другое сообщение; хвост работы остается раскрытым",
  },
  {
    value: "completed-turn",
    label: "Только в завершенных ходах",
    hint: "В текущем ходе активность раскрыта целиком и сворачивается после ответа",
  },
  {
    value: "always",
    label: "Сразу все",
    hint: "Любая активность сворачивается сразу, даже в идущем ходе: на экране только ее сводка",
  },
];

const summaryHint = computed(
  () => SUMMARY_OPTIONS.find((option) => option.value === activitySummaryStyle.value)?.hint ?? "",
);
const collapseHint = computed(
  () => COLLAPSE_OPTIONS.find((option) => option.value === activityCollapseMode.value)?.hint ?? "",
);
</script>

<template>
  <section class="activity-section">
    <h2 class="section-title">Лента чата</h2>
    <p class="section-hint">Как показывать действия агента между текстовыми ответами</p>

    <div class="option-block">
      <span class="option-title">Вид свернутой активности</span>
      <div class="option-row" role="radiogroup" aria-label="Вид свернутой активности">
        <button
          v-for="option in SUMMARY_OPTIONS"
          :key="option.value"
          class="option"
          :class="{ active: activitySummaryStyle === option.value }"
          role="radio"
          :aria-checked="activitySummaryStyle === option.value"
          @click="setActivitySummaryStyle(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <p class="option-hint">{{ summaryHint }}</p>
    </div>

    <div class="option-block">
      <span class="option-title">Когда сворачивать</span>
      <div class="option-row" role="radiogroup" aria-label="Когда сворачивать активность">
        <button
          v-for="option in COLLAPSE_OPTIONS"
          :key="option.value"
          class="option"
          :class="{ active: activityCollapseMode === option.value }"
          role="radio"
          :aria-checked="activityCollapseMode === option.value"
          @click="setActivityCollapseMode(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <p class="option-hint">{{ collapseHint }}</p>
    </div>
  </section>
</template>

<style scoped>
.activity-section {
  flex-shrink: 0;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint {
  margin: 3px 0 10px;
  font-size: 12px;
  color: var(--text-dim);
}

.option-block {
  margin-top: 10px;
}

.option-title {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-dim);
}

.option-row {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-high);
}

.option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.option:hover {
  color: var(--text);
}

.option.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 500;
}

.option-hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--text-faint);
}
</style>
