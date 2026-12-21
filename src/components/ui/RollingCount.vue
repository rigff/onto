<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { buildRollCells } from "../../lib/modules/rolling-text";

const props = defineProps<{ value: string | number }>();

/** Прокрутка срабатывает только для устоявшегося значения: если счетчик
 *  меняется чаще, чем раз в QUIET_MS (стрим символов, пачка событий),
 *  текст обновляется молча, без карусели. */
const ROLL_MS = 150;
const QUIET_MS = 320;

const current = ref(String(props.value));
const leaving = ref<string | null>(null);
const rollToken = ref(0);
let rollTimer: number | undefined;
let lastChangeAt = performance.now();

/** Куски для посимвольной прокрутки: только изменившиеся цифры. */
const cells = computed(() => {
  if (leaving.value === null) return null;
  return buildRollCells(leaving.value, current.value);
});

const wholeRoll = computed(() => leaving.value !== null && cells.value === null);

watch(
  () => props.value,
  (next) => {
    const text = String(next);
    if (text === current.value) return;
    const now = performance.now();
    const settled = now - lastChangeAt >= QUIET_MS;
    lastChangeAt = now;
    if (!settled) {
      current.value = text;
      return;
    }
    leaving.value = current.value;
    current.value = text;
    rollToken.value += 1;
    window.clearTimeout(rollTimer);
    rollTimer = window.setTimeout(() => {
      rollTimer = undefined;
      leaving.value = null;
    }, ROLL_MS);
  },
);

onBeforeUnmount(() => window.clearTimeout(rollTimer));
</script>

<template>
  <span class="rolling-count" :class="{ whole: wholeRoll }">
    <template v-if="cells">
      <template v-for="cell in cells" :key="cell.changed ? `${rollToken}:${cell.key}` : cell.key">
        <span v-if="cell.changed" class="rolling-digit">
          <span v-if="cell.before" class="rolling-digit-leaving" aria-hidden="true">{{ cell.before }}</span>
          <span class="rolling-digit-current">{{ cell.after }}</span>
        </span>
        <span v-else class="rolling-static">{{ cell.text }}</span>
      </template>
    </template>
    <template v-else-if="wholeRoll">
      <span class="rolling-count-leaving" aria-hidden="true">{{ leaving }}</span>
      <span :key="rollToken" class="rolling-count-current rolled">{{ current }}</span>
    </template>
    <span v-else class="rolling-static">{{ current }}</span>
  </span>
</template>

<style scoped>
.rolling-count {
  display: inline-grid;
  grid-auto-flow: column;
  align-items: baseline;
  justify-content: start;
  overflow: hidden;
  vertical-align: baseline;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: pre;
}

.rolling-static {
  white-space: pre;
}

.rolling-digit {
  display: inline-grid;
  overflow: hidden;
  vertical-align: baseline;
}

.rolling-digit-current,
.rolling-digit-leaving {
  grid-area: 1 / 1;
  justify-self: start;
  white-space: pre;
}

.rolling-digit-current {
  animation: rolling-count-in 0.15s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.rolling-digit-leaving {
  pointer-events: none;
  animation: rolling-count-out 0.15s cubic-bezier(0.2, 0.9, 0.3, 1) forwards;
}

/* Смена структуры строки (другие разряды): крутим значение целиком. */
.rolling-count.whole .rolling-count-current,
.rolling-count.whole .rolling-count-leaving {
  grid-area: 1 / 1;
  justify-self: start;
  white-space: nowrap;
}

.rolling-count.whole .rolling-count-current.rolled {
  animation: rolling-count-in 0.15s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.rolling-count.whole .rolling-count-leaving {
  pointer-events: none;
  animation: rolling-count-out 0.15s cubic-bezier(0.2, 0.9, 0.3, 1) forwards;
}

@keyframes rolling-count-in {
  from {
    opacity: 0;
    transform: translateY(45%);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes rolling-count-out {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(-45%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .rolling-digit-current,
  .rolling-digit-leaving,
  .rolling-count.whole .rolling-count-current.rolled,
  .rolling-count.whole .rolling-count-leaving {
    animation: none;
  }

  .rolling-digit-leaving,
  .rolling-count.whole .rolling-count-leaving {
    display: none;
  }
}
</style>
