<script setup lang="ts">
import { computed, nextTick, useTemplateRef, type ComponentPublicInstance } from "vue";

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
  { value: "cli", label: "Как в CLI", hint: "Одна строка: ✻ Работал 1м 34 с · 3 шага · токены" },
  { value: "minimal", label: "Кратко", hint: "Только действия, токены и время; состав скрыт" },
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

const STYLE_SAMPLES: Record<ActivitySummaryStyle, string> = {
  summary: "Read ×2, Bash ×5, Write ×1, Размышления ×6 · 8 действий · 13 218 ток. · 1м 29 с",
  cli: "✻ Работал 1м 29 с · 8 шагов · 13 218 ток.",
  minimal: "Скрыто 8 действий · 13 218 ток. · 1м 29 с",
};

const summaryButtons = useTemplateRef<HTMLButtonElement[]>("summaryButtons");
const collapseButtons = useTemplateRef<HTMLButtonElement[]>("collapseButtons");

const summaryHint = computed(
  () => SUMMARY_OPTIONS.find((option) => option.value === activitySummaryStyle.value)?.hint ?? "",
);
const collapseHint = computed(
  () => COLLAPSE_OPTIONS.find((option) => option.value === activityCollapseMode.value)?.hint ?? "",
);
const styleSample = computed(() => STYLE_SAMPLES[activitySummaryStyle.value]);

/** Стрелки, Home и End водят выбор по радиогруппе, как в нативном radio. */
async function onRadioKeydown<T extends string>(
  event: KeyboardEvent,
  values: readonly T[],
  current: string,
  select: (value: T) => void,
  buttonsRef: HTMLButtonElement[] | null,
): Promise<void> {
  const index = values.indexOf(current as T);
  if (index < 0) return;
  let next = index;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % values.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + values.length) % values.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = values.length - 1;
  else return;
  event.preventDefault();
  const value = values[next];
  if (!value) return;
  select(value);
  await nextTick();
  const buttons = (buttonsRef ?? []).map((item) =>
    item instanceof HTMLButtonElement ? item : (item as ComponentPublicInstance | null)?.$el,
  );
  const target = buttons[next];
  if (target instanceof HTMLElement) target.focus();
}

const summaryValues = SUMMARY_OPTIONS.map((option) => option.value);
const collapseValues = COLLAPSE_OPTIONS.map((option) => option.value);
</script>

<template>
  <section class="activity-section">
    <h2 class="section-title">Лента чата</h2>
    <p class="section-hint">Как показывать действия агента между текстовыми ответами</p>

    <div class="option-block">
      <span id="activity-style-title" class="option-title">Вид свернутой активности</span>
      <div
        class="option-row"
        role="radiogroup"
        aria-labelledby="activity-style-title"
        aria-describedby="activity-style-hint"
        @keydown="onRadioKeydown($event, summaryValues, activitySummaryStyle, setActivitySummaryStyle, summaryButtons)"
      >
        <button
          v-for="option in SUMMARY_OPTIONS"
          :key="option.value"
          ref="summaryButtons"
          class="option"
          :class="{ active: activitySummaryStyle === option.value }"
          role="radio"
          :aria-checked="activitySummaryStyle === option.value"
          :tabindex="activitySummaryStyle === option.value ? 0 : -1"
          @click="setActivitySummaryStyle(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <p id="activity-style-hint" class="option-hint" aria-live="polite">{{ summaryHint }}</p>
      <p class="style-preview" aria-label="Пример свернутой строки">{{ styleSample }}</p>
    </div>

    <div class="option-block">
      <span id="activity-collapse-title" class="option-title">Когда сворачивать</span>
      <div
        class="option-row"
        role="radiogroup"
        aria-labelledby="activity-collapse-title"
        aria-describedby="activity-collapse-hint"
        @keydown="onRadioKeydown($event, collapseValues, activityCollapseMode, setActivityCollapseMode, collapseButtons)"
      >
        <button
          v-for="option in COLLAPSE_OPTIONS"
          :key="option.value"
          ref="collapseButtons"
          class="option"
          :class="{ active: activityCollapseMode === option.value }"
          role="radio"
          :aria-checked="activityCollapseMode === option.value"
          :tabindex="activityCollapseMode === option.value ? 0 : -1"
          @click="setActivityCollapseMode(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <p id="activity-collapse-hint" class="option-hint" aria-live="polite">{{ collapseHint }}</p>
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

.style-preview {
  margin: 6px 0 0;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--code-bg);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }

  .option-title {
    font-size: 13px;
  }

  .option-row {
    flex-wrap: wrap;
  }

  .option {
    min-height: 42px;
    padding: 10px 14px;
    font-size: 14px;
  }

  .option-hint {
    font-size: 13px;
  }

  .style-preview {
    font-size: 13px;
  }
}
</style>
