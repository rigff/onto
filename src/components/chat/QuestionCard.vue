<script setup lang="ts">
import { computed, reactive, ref } from "vue";

import { resolvePermission, resolveQuestion } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

interface QuestionOption {
  label: string;
  description?: string;
}

interface Question {
  question: string;
  header?: string;
  options?: QuestionOption[];
  multiSelect?: boolean;
}

const props = defineProps<{ tab: SessionTab }>();

const questions = computed<Question[]>(() => {
  const data = props.tab.pendingPermission?.inputData as { questions?: Question[] } | undefined;
  return Array.isArray(data?.questions) ? data.questions : [];
});

// Карточка сворачивается в строку, чтобы можно было читать чат выше.
const collapsed = ref(false);

const heading = computed(() => {
  const count = questions.value.length;
  const header = questions.value[0]?.header?.trim();
  if (header) return count > 1 ? `${header} (${count})` : header;
  return count > 1 ? `Вопросы (${count})` : "Вопрос от Claude";
});

const preview = computed(() => questions.value[0]?.question ?? "");

// Выбор и свой текст по индексу вопроса; свой текст важнее выбора.
const choices = reactive<Record<number, string[]>>({});
const custom = reactive<Record<number, string>>({});

function isChosen(questionIndex: number, label: string): boolean {
  return (choices[questionIndex] ?? []).includes(label);
}

function isCustomActive(questionIndex: number): boolean {
  return (custom[questionIndex] ?? "").trim().length > 0;
}

function toggle(questionIndex: number, option: QuestionOption, multi?: boolean): void {
  if (multi) {
    const current = choices[questionIndex] ?? [];
    choices[questionIndex] = current.includes(option.label)
      ? current.filter((item) => item !== option.label)
      : [...current, option.label];
    return;
  }
  choices[questionIndex] = [option.label];
}

/** Ответ на вопрос: свой текст либо выбранные варианты через запятую. */
function answerFor(questionIndex: number): string {
  const text = (custom[questionIndex] ?? "").trim();
  if (text) return text;
  return (choices[questionIndex] ?? []).join(", ");
}

const allAnswered = computed(() =>
  questions.value.every((_, index) => answerFor(index).length > 0),
);

async function submit(): Promise<void> {
  const answers: Record<string, string> = {};
  questions.value.forEach((question, index) => {
    answers[question.question] = answerFor(index);
  });
  await resolveQuestion(props.tab.id, answers);
}
</script>

<template>
  <div class="question-card" :class="{ collapsed }">
    <button
      class="card-toggle"
      :title="collapsed ? 'Развернуть вопрос' : 'Свернуть вопрос'"
      @click="collapsed = !collapsed"
    >
      <Icon class="row-icon" name="chevron" :size="12" :rotate="collapsed ? 0 : 90" />
      <span class="card-heading">{{ heading }}</span>
      <span v-if="collapsed" class="card-preview">{{ preview }}</span>
    </button>
    <template v-if="!collapsed">
      <div v-for="(question, qi) in questions" :key="qi" class="question">
        <p v-if="question.header" class="question-header">{{ question.header }}</p>
        <p class="question-text">{{ question.question }}</p>
        <div class="options">
          <button
            v-for="option in question.options"
            :key="option.label"
            class="option"
            :class="{
              selected: isChosen(qi, option.label) && !isCustomActive(qi),
              multi: question.multiSelect,
            }"
            @click="toggle(qi, option, question.multiSelect)"
          >
            <span class="option-mark">
              <Icon v-if="isChosen(qi, option.label)" name="check" :size="11" />
            </span>
            <span class="option-body">
              <span class="option-label">{{ option.label }}</span>
              <span v-if="option.description" class="option-desc">{{ option.description }}</span>
            </span>
          </button>
          <input
            v-model="custom[qi]"
            class="option-other"
            :placeholder="question.multiSelect ? 'Свой вариант (несколько через запятую)...' : 'Свой вариант ответа...'"
          />
        </div>
      </div>
      <div class="actions">
        <button class="deny" @click="resolvePermission(tab.id, false)">Отклонить</button>
        <button class="submit" :disabled="!allAnswered" @click="submit">Ответить</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.question-card {
  margin: 0 16px 10px;
  padding: 12px 14px;
  background: var(--glass-panel);
  border: 1px solid var(--blue);
  border-radius: var(--radius);
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 50vh;
  overflow-y: auto;
}

.question-header {
  margin: 0 0 2px;
  color: var(--blue);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.question-card.collapsed {
  gap: 0;
  padding: 8px 14px;
}

.card-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 0;
  background: transparent;
  border: none;
  color: var(--blue);
  text-align: left;
  min-width: 0;
}

.card-heading {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.card-preview {
  flex: 1;
  min-width: 0;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.question-text {
  margin: 0 0 8px;
  color: var(--text);
  font-size: 14px;
}

.options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 10px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  text-align: left;
}

.option:hover {
  border-color: var(--blue);
}

.option.selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.option-mark {
  width: 15px;
  height: 15px;
  margin-top: 2px;
  flex-shrink: 0;
  border: 1px solid var(--text-faint);
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--bg);
}

.option.multi .option-mark {
  border-radius: 4px;
}

.option.selected .option-mark {
  background: var(--accent);
  border-color: var(--accent);
}

.option-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.option-label {
  color: var(--text);
  font-size: 13px;
}

.option-desc {
  color: var(--text-faint);
  font-size: 12px;
}

.option-other {
  padding: 7px 10px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  outline: none;
  font-size: 13px;
}

.option-other:focus {
  border-color: var(--blue);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.deny {
  padding: 6px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
  font-size: 13px;
}

.submit {
  padding: 6px 16px;
  background: var(--blue-soft);
  border: 1px solid var(--blue);
  border-radius: 6px;
  color: var(--blue);
  font-size: 13px;
  font-weight: 600;
}

.submit:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
