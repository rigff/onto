<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { openHandoffDialog } from "../../lib/modules/handoff-dialog";
import {
  hasSpecContent,
  setSpecHidden,
  specEditRequest,
  specFor,
  writeSessionSpec,
} from "../../lib/modules/session-spec";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

/** Закрепленная карточка «Задача» над лентой: цель, критерии приемки и
 *  ограничения сессии. Редактируется, сворачивается, ведет в Handoff. */
const props = defineProps<{ tab: SessionTab }>();

const spec = computed(() => specFor(props.tab.id));
const editing = ref(false);
const goal = ref("");
const criteria = ref("");
const constraints = ref("");
const error = ref<string | null>(null);
const goalElement = ref<HTMLTextAreaElement | null>(null);

async function startEditing(): Promise<void> {
  const current = spec.value;
  goal.value = current?.goal ?? "";
  criteria.value = current?.criteria ?? "";
  constraints.value = current?.constraints ?? "";
  error.value = null;
  editing.value = true;
  if (current?.hidden) setSpecHidden(props.tab.id, false);
  // Фокус в первое поле: редактор открывается с клавиатуры и Esc сразу работает.
  await nextTick();
  goalElement.value?.focus();
}

watch(
  () => specEditRequest.value,
  () => {
    if (specEditRequest.value > 0) startEditing();
  },
);

// Смена вкладки закрывает редактор, не сохраняя недописанное.
watch(
  () => props.tab.id,
  () => {
    editing.value = false;
  },
);

function save(): void {
  const next = { goal: goal.value, criteria: criteria.value, constraints: constraints.value };
  if (!hasSpecContent(next)) {
    error.value = "Заполните хотя бы цель: пустую задачу сохранять нечего";
    return;
  }
  error.value = null;
  writeSessionSpec(props.tab.id, next);
  editing.value = false;
}

function cancel(): void {
  editing.value = false;
  error.value = null;
}

function hide(): void {
  setSpecHidden(props.tab.id, true);
}

function reveal(): void {
  setSpecHidden(props.tab.id, false);
}

function openHandoff(): void {
  openHandoffDialog(props.tab.id);
}
</script>

<template>
  <section v-if="editing" class="spec-card editing" aria-label="Задача сессии" @keydown.esc.stop="cancel">
    <div class="spec-head">
      <span class="spec-title"><Icon class="row-icon" name="pin" :size="12" /> Задача сессии</span>
    </div>
    <label class="spec-field">
      <span class="spec-label">Цель</span>
      <textarea ref="goalElement" v-model="goal" class="spec-input" rows="2" aria-label="Цель задачи" placeholder="Что должно получиться в итоге" />
    </label>
    <label class="spec-field">
      <span class="spec-label">Критерии приемки</span>
      <textarea v-model="criteria" class="spec-input" rows="3" aria-label="Критерии приемки" placeholder="По одному пункту в строке: тесты, проверки, поведение" />
    </label>
    <label class="spec-field">
      <span class="spec-label">Ограничения</span>
      <textarea v-model="constraints" class="spec-input" rows="2" aria-label="Ограничения задачи" placeholder="Что нельзя трогать, какие рамки и правила" />
    </label>
    <p v-if="error" class="spec-error" role="alert">{{ error }}</p>
    <div class="spec-actions">
      <button class="spec-button" type="button" @click="cancel">Отмена</button>
      <button class="spec-button primary" type="button" @click="save">Сохранить задачу</button>
    </div>
  </section>
  <section v-else-if="spec && hasSpecContent(spec)" class="spec-card" aria-label="Задача сессии">
    <template v-if="spec.hidden">
      <div class="spec-head">
        <button class="spec-reveal" type="button" @click="reveal">
          <Icon class="row-icon" name="pin" :size="12" />
          <span>Показать задачу сессии</span>
        </button>
      </div>
    </template>
    <template v-else>
      <div class="spec-head">
        <span class="spec-title"><Icon class="row-icon" name="pin" :size="12" /> Задача сессии</span>
        <span class="spec-buttons">
          <button class="spec-link" type="button" v-tooltip="'Собрать бриф для передачи сессии'" @click="openHandoff">
            Handoff
          </button>
          <button class="spec-link" type="button" @click="startEditing">Изменить</button>
          <button class="spec-link" type="button" @click="hide">Скрыть</button>
        </span>
      </div>
      <dl class="spec-values">
        <div v-if="spec.goal" class="spec-row">
          <dt>Цель</dt>
          <dd>{{ spec.goal }}</dd>
        </div>
        <div v-if="spec.criteria" class="spec-row">
          <dt>Критерии</dt>
          <dd class="pre-line">{{ spec.criteria }}</dd>
        </div>
        <div v-if="spec.constraints" class="spec-row">
          <dt>Ограничения</dt>
          <dd class="pre-line">{{ spec.constraints }}</dd>
        </div>
      </dl>
    </template>
  </section>
</template>

<style scoped>
.spec-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0 20px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}

.spec-card.editing {
  padding: 10px 12px;
}

.spec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.spec-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

/* Действия карточки тихие до наведения/фокуса; на тач-экране видны всегда. */
.spec-buttons {
  display: inline-flex;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.spec-card:hover .spec-buttons,
.spec-card:focus-within .spec-buttons,
.spec-card.editing .spec-buttons {
  opacity: 1;
  pointer-events: auto;
}

.spec-link,
.spec-reveal {
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.spec-reveal {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.spec-link:hover,
.spec-reveal:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.spec-link:focus-visible,
.spec-reveal:focus-visible,
.spec-button:focus-visible,
.spec-input:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.spec-values {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
}

.spec-row {
  display: flex;
  gap: 8px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.45;
}

.spec-row dt {
  flex-shrink: 0;
  width: 92px;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.55;
}

.spec-row dd {
  margin: 0;
  min-width: 0;
  color: var(--text);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  word-break: break-word;
}

.spec-row dd.pre-line {
  white-space: pre-line;
}

.spec-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.spec-label {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.spec-input {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--paper);
  color: var(--text);
  font-size: 13px;
  line-height: 1.4;
  resize: vertical;
}

.spec-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.spec-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.spec-button {
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.spec-button:hover {
  color: var(--text);
  background: var(--hover);
}

.spec-button.primary {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.spec-button.primary:hover {
  filter: brightness(1.08);
}

@media (max-width: 720px) {
  .spec-card {
    margin: 0 12px;
  }

  .spec-buttons {
    opacity: 1;
    pointer-events: auto;
  }

  .spec-link,
  .spec-reveal {
    min-height: 42px;
    padding: 8px 10px;
    font-size: 13px;
  }

  .spec-input {
    font-size: 16px;
  }

  .spec-button {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }
}
</style>
