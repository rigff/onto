<script setup lang="ts">
import { computed } from "vue";

import { plural } from "../../lib/modules/activity-summary";
import { formatUsd } from "../../lib/modules/autonomy";
import { formatRetroDuration, type ShiftRetro } from "../../lib/modules/retro";

/** Содержимое ретро смены (B13): карточки итогов, проверки и ошибки,
 *  инструменты, повторы и последний итог ассистента. */
const props = defineProps<{ retro: ShiftRetro }>();

const verifyText = computed(() => {
  const runs = props.retro.verifyRuns;
  if (runs === 0) return "не запускались";
  const base = `${runs} ${plural(runs, "прогон", "прогона", "прогонов")}`;
  if (props.retro.verifyFailed === 0) return `${base}, все зеленые`;
  return `${base}, с ошибками ${props.retro.verifyFailed}`;
});

const budgetNote = computed(() =>
  props.retro.budgetUsd > 0 ? `лимит ${formatUsd(props.retro.budgetUsd)}` : "без лимита",
);
</script>

<template>
  <div v-if="!retro.hasShift" class="retro-empty" role="status">
    <p class="retro-empty-title">Автопилот в этой сессии не запускался</p>
    <p class="retro-empty-hint">
      Запусти смену в режиме «Автопилот», и здесь появится отчет: длительность, расход,
      ошибки и повторяющиеся вызовы инструментов.
    </p>
  </div>
  <div v-else class="retro-report">
    <dl class="retro-cards">
      <div class="retro-card">
        <dt>Длительность</dt>
        <dd class="retro-value">{{ formatRetroDuration(retro.durationMs) }}</dd>
        <dd class="retro-note">{{ retro.statusLabel }}</dd>
      </div>
      <div class="retro-card">
        <dt>Расход</dt>
        <dd class="retro-value">{{ formatUsd(retro.costUsd) }}</dd>
        <dd class="retro-note">{{ budgetNote }}</dd>
      </div>
      <div class="retro-card">
        <dt>Продолжений</dt>
        <dd class="retro-value">{{ retro.continues }}</dd>
        <dd class="retro-note">сжатий контекста: {{ retro.compactions }}</dd>
      </div>
      <div class="retro-card">
        <dt>Запросов человека</dt>
        <dd class="retro-value">{{ retro.humanMessages }}</dd>
        <dd class="retro-note">вызовов инструментов: {{ retro.toolCalls }}</dd>
      </div>
    </dl>

    <dl class="retro-facts">
      <div class="retro-fact">
        <dt>Проверки после хода</dt>
        <dd :class="{ bad: retro.verifyFailed > 0 }">{{ verifyText }}</dd>
      </div>
      <div class="retro-fact">
        <dt>Ошибки API</dt>
        <dd :class="{ bad: retro.apiErrors > 0 }">{{ retro.apiErrors }}</dd>
      </div>
      <div class="retro-fact">
        <dt>Ошибки инструментов</dt>
        <dd :class="{ bad: retro.toolErrors > 0 }">{{ retro.toolErrors }}</dd>
      </div>
    </dl>

    <div class="retro-section">
      <h3 class="retro-section-title">Инструменты</h3>
      <p v-if="retro.toolUsage.length === 0" class="retro-muted">Вызовов инструментов не было</p>
      <ul v-else class="retro-list">
        <li v-for="usage in retro.toolUsage" :key="usage.toolName" class="retro-row">
          <span class="retro-tool">{{ usage.toolName }}</span>
          <span class="retro-count">{{ usage.count }}</span>
          <span v-if="usage.errors > 0" class="retro-badge">ошибок {{ usage.errors }}</span>
        </li>
      </ul>
    </div>

    <div class="retro-section">
      <h3 class="retro-section-title">Повторы</h3>
      <p v-if="retro.repeats.length === 0" class="retro-muted">
        Одинаковых вызовов с тем же вводом не было
      </p>
      <ul v-else class="retro-list">
        <li v-for="repeat in retro.repeats" :key="repeat.toolName + repeat.brief" class="retro-row repeat">
          <span class="retro-tool">{{ repeat.toolName }} ×{{ repeat.count }}</span>
          <span class="retro-brief">{{ repeat.brief || "без параметров" }}</span>
        </li>
      </ul>
    </div>

    <div v-if="retro.lastResult" class="retro-section">
      <h3 class="retro-section-title">Последний итог</h3>
      <p class="retro-result">{{ retro.lastResult }}</p>
    </div>
  </div>
</template>

<style scoped>
.retro-empty {
  padding: 18px 14px;
  border: 1px dashed var(--border);
  border-radius: 12px;
  text-align: center;
}

.retro-empty-title {
  margin: 0;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
}

.retro-empty-hint {
  margin: 6px auto 0;
  max-width: 360px;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.retro-report {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.retro-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.retro-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.retro-card dt {
  color: var(--text-faint);
  font-size: 12px;
}

.retro-value {
  margin: 0;
  color: var(--text);
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.retro-note {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.3;
}

.retro-facts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.retro-fact {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}

.retro-fact dt {
  color: var(--text-faint);
}

.retro-fact dd {
  margin: 0;
  color: var(--text-dim);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.retro-fact dd.bad {
  color: var(--danger);
  font-weight: 600;
}

.retro-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.retro-section-title {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.retro-muted {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
}

.retro-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.retro-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 8px;
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  font-size: 12px;
}

.retro-tool {
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.retro-count {
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}

/* Красный текст на мягкой подложке не дотягивает до контраста: сам текст
   обычный, красными остаются рамка и подложка. */
.retro-badge {
  margin-left: auto;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  border-radius: 999px;
  background: var(--danger-soft);
  color: var(--text);
  font-size: 12px;
}

.retro-brief {
  flex-basis: 100%;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 11px;
  word-break: break-word;
}

.retro-result {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-line;
  word-break: break-word;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 5;
  -webkit-box-orient: vertical;
}

@media (max-width: 720px) {
  .retro-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .retro-empty-title {
    font-size: 15px;
  }

  .retro-empty-hint,
  .retro-section-title,
  .retro-muted,
  .retro-row,
  .retro-result,
  .retro-fact {
    font-size: 13px;
  }

  .retro-brief {
    font-size: 12px;
  }
}
</style>
