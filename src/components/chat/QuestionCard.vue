<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";

import { resolvePermission, resolveQuestion } from "../../lib/modules/session-manager";
import { canTakeAutofocus, onArrowNavigate } from "../../lib/modules/ui-focus";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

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
const cardElement = ref<HTMLElement | null>(null);
const requestId = computed(() => props.tab.pendingPermission?.requestId ?? "");

const heading = computed(() => {
  const count = questions.value.length;
  const header = questions.value[0]?.header?.trim();
  if (header) return count > 1 ? `${header} (${count})` : header;
  return count > 1 ? `Вопросы (${count})` : "Вопрос от Claude";
});

const preview = computed(() => questions.value[0]?.question ?? "");

/** Заголовок первого вопроса уже вынесен в шапку карточки: не дублируем. */
function showsHeader(question: Question, index: number): boolean {
  return index > 0 && Boolean(question.header?.trim());
}

// Выбор и свой текст по индексу вопроса; свой текст важнее выбора.
const choices = reactive<Record<number, string[]>>({});
const custom = reactive<Record<number, string>>({});

function isChosen(questionIndex: number, label: string): boolean {
  return (choices[questionIndex] ?? []).includes(label);
}

function isCustomActive(questionIndex: number): boolean {
  return (custom[questionIndex] ?? "").trim().length > 0;
}

/** Свой текст подменяет выбор: показываем это явно под полем. */
function overridesChoice(questionIndex: number): boolean {
  return isCustomActive(questionIndex) && (choices[questionIndex]?.length ?? 0) > 0;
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

function isAnswered(questionIndex: number): boolean {
  return answerFor(questionIndex).length > 0;
}

const allAnswered = computed(() =>
  questions.value.every((_, index) => isAnswered(index)),
);

/** Фокус на первый вариант вопроса: решение принимается с клавиатуры
 *  сразу, без прохода Tab-ом через всю ленту. */
function focusCard(): void {
  if (collapsed.value || !canTakeAutofocus()) return;
  const target = cardElement.value?.querySelector<HTMLElement>(".option, .option-other, .deny");
  target?.focus();
}

watch(
  requestId,
  async (id) => {
    if (!id) return;
    collapsed.value = false;
    await nextTick();
    focusCard();
  },
  { immediate: true },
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
  <div ref="cardElement" class="question-card" :class="{ collapsed }">
    <button
      class="card-toggle"
      :aria-expanded="!collapsed"
      aria-controls="question-card-body"
      v-tooltip="collapsed ? 'Развернуть вопрос' : 'Свернуть вопрос'"
      @click="collapsed = !collapsed"
    >
      <Icon class="row-icon" name="chevron" :size="12" :rotate="collapsed ? 0 : 90" />
      <span class="card-heading">{{ heading }}</span>
      <span v-if="collapsed" class="card-preview">{{ preview }}</span>
    </button>
    <Transition name="fold">
      <div v-if="!collapsed" class="question-fold fold">
        <div class="fold-inner">
          <div id="question-card-body" class="question-body">
            <div v-for="(question, qi) in questions" :key="qi" class="question" :class="{ missing: !isAnswered(qi) }">
              <p v-if="showsHeader(question, qi)" class="question-header">{{ question.header }}</p>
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
                  :aria-pressed="isChosen(qi, option.label)"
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
                <p v-if="overridesChoice(qi)" class="option-note">
                  Уйдет только свой вариант: выбранные варианты не учитываются.
                </p>
              </div>
              <p v-if="!isAnswered(qi)" class="question-missing">Нужен ответ: выберите вариант или впишите свой.</p>
            </div>
          </div>
          <div class="actions" @keydown="onArrowNavigate">
            <p v-if="!allAnswered" id="question-missing-hint" class="missing-summary">
              Ответьте на все вопросы
            </p>
            <button class="deny" @click="resolvePermission(tab.id, false)">Отклонить</button>
            <button
              class="submit"
              :disabled="!allAnswered"
              v-tooltip="allAnswered ? 'Отправить ответы' : 'Ответьте на все вопросы, чтобы отправить'"
              :aria-describedby="allAnswered ? undefined : 'question-missing-hint'"
              @click="submit"
            >
              Ответить
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.question-card {
  margin: 0 70px 10px 20px;
  padding: 0;
  background: var(--glass-panel);
  border: 1px solid var(--blue);
  border-radius: var(--radius);
  display: flex;
  flex-direction: column;
  max-height: min(calc(var(--viewport-h, 100vh) * 50 / 100), calc(var(--viewport-h, 100vh) * 38 / 100));
  overflow: hidden;
}

.question-header {
  margin: 0 0 2px;
  color: var(--blue);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

/* Тело вопросов скроллится отдельно, кнопки решения всегда видны в футере.
   Обертка сворачивания растягивается на остаток высоты карточки. */
.question-fold {
  flex: 1 1 auto;
  min-height: 0;
}

.question-fold .fold-inner {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.question-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.question-card.collapsed {
  gap: 0;
}

.card-toggle {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 14px;
  background: transparent;
  border: none;
  color: var(--blue);
  text-align: left;
  min-width: 0;
}

.question-card.collapsed .card-toggle {
  padding: 8px 14px;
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

.question.missing .option-other {
  border-color: var(--border-strong);
}

.question-missing {
  margin: 6px 0 0;
  color: var(--text-faint);
  font-size: 12px;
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

.option-note {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
}

.missing-summary {
  margin: 0 auto 0 0;
  color: var(--text-dim);
  font-size: 12px;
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

@container (max-width: 560px) {
  .question-card {
    margin: 0 16px 10px 20px;
  }
}

@container (max-width: 480px) {
  .question-card {
    margin: 0 12px 10px;
  }
}

@media (max-width: 720px) {
  .card-toggle {
    min-height: 42px;
  }

  .question-text {
    font-size: 15px;
  }

  .option {
    padding: 11px 12px;
  }

  .option-label {
    font-size: 15px;
  }

  .option-desc {
    font-size: 13px;
  }

  .option-other {
    min-height: 44px;
    font-size: 16px;
  }

  .option-note,
  .question-missing,
  .missing-summary {
    font-size: 13px;
  }

  .deny,
  .submit {
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
  }
}
</style>
