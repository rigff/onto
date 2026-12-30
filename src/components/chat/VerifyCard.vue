<script setup lang="ts">
import { ref, watch } from "vue";

import { verifyResultLabel, verifySummaryLabel } from "../../lib/modules/verify-gates";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";

/** Карточка проверок после хода автопилота: статус и вывод команд.
 *  Провал раскрыт сразу - ради вывода ошибки проверка и нужна. */
const props = defineProps<{ message: DisplayMessage }>();

const expanded = ref(false);
let userToggled = false;

watch(
  () => props.message.verify,
  (report) => {
    if (report && !report.ok && !userToggled) expanded.value = true;
  },
  { immediate: true },
);

function toggle(): void {
  userToggled = true;
  expanded.value = !expanded.value;
}
</script>

<template>
  <div
    class="verify-card"
    :class="{ failed: message.verify && !message.verify.ok, passed: message.verify?.ok }"
  >
    <div class="verify-head">
      <Icon
        v-if="message.verifyPending"
        class="verify-spinner row-icon"
        name="asterisk"
        :size="13"
      />
      <Icon
        v-else-if="message.verify?.ok"
        class="verify-icon ok row-icon"
        name="check"
        :size="13"
      />
      <Icon v-else class="verify-icon fail row-icon" name="x" :size="13" />
      <span class="verify-title" :role="message.verifyPending ? 'status' : undefined">
        {{
          message.verifyPending
            ? "Проверяю после хода…"
            : message.verify
              ? verifySummaryLabel(message.verify)
              : "Проверки после хода"
        }}
      </span>
      <button
        v-if="message.verify"
        class="verify-toggle"
        type="button"
        :aria-expanded="expanded"
        @click="toggle"
      >
        <Icon name="chevron" :size="11" :rotate="expanded ? 90 : 0" />
        <span>{{ expanded ? "Скрыть вывод" : "Показать вывод" }}</span>
      </button>
    </div>
    <Transition name="fold">
      <div v-if="message.verify && expanded" class="verify-body fold">
        <div class="fold-inner">
          <div
            v-for="(result, index) in message.verify.results"
            :key="index"
            class="verify-result"
          >
            <div class="verify-result-head">
              <span class="verify-result-command" v-tooltip="result.command">{{ result.command }}</span>
              <span class="verify-result-status" :class="result.ok ? 'ok' : 'fail'">
                {{ verifyResultLabel(result) }}
              </span>
            </div>
            <pre v-if="result.output.trim()" class="verify-output">{{ result.output }}</pre>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.verify-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.verify-card.failed {
  border-color: var(--danger);
}

.verify-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.verify-icon.ok {
  color: var(--green);
}

.verify-icon.fail {
  color: var(--danger);
}

.verify-spinner {
  color: var(--text-faint);
  animation: verify-spin 1.5s linear infinite;
}

@keyframes verify-spin {
  to {
    transform: rotate(360deg);
  }
}

.verify-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

/* Действие карточки тихое до наведения/фокуса; на тач-экране видно всегда. */
.verify-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  font-size: 12px;
  opacity: 0;
  pointer-events: none;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease,
    opacity 0.12s ease;
}

.verify-card:hover .verify-toggle,
.verify-card:focus-within .verify-toggle,
.verify-toggle:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

.verify-toggle:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border);
}

.verify-toggle:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.verify-body {
  border-top: 1px solid var(--border);
}

.fold-inner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
}

.verify-result {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.verify-result-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.verify-result-command {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
}

.verify-result-status {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 500;
}

.verify-result-status.ok {
  color: var(--green);
}

.verify-result-status.fail {
  color: var(--danger);
}

.verify-output {
  margin: 0;
  padding: 6px 8px;
  max-height: 180px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-high);
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 720px) {
  .verify-toggle {
    min-height: 42px;
    padding: 6px 10px;
    font-size: 13px;
    opacity: 1;
    pointer-events: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .verify-spinner {
    animation: none;
  }
}
</style>
