<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";

const props = defineProps<{ value: string | number }>();

/** Прокрутка срабатывает только для устоявшегося значения: если счетчик
 *  меняется чаще, чем раз в QUIET_MS (стрим символов, пачка событий),
 *  текст обновляется молча, без карусели. */
const ROLL_MS = 150;
const QUIET_MS = 320;

const current = ref(String(props.value));
const leaving = ref<string | null>(null);
const rolled = ref(false);
const rollToken = ref(0);
let rollTimer: number | undefined;
let lastChangeAt = performance.now();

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
    rolled.value = true;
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
  <span class="rolling-count">
    <span v-if="leaving !== null" class="rolling-count-leaving" aria-hidden="true">{{ leaving }}</span>
    <span :key="rollToken" class="rolling-count-current" :class="{ rolled }">{{ current }}</span>
  </span>
</template>

<style scoped>
.rolling-count {
  display: inline-grid;
  overflow: hidden;
  vertical-align: baseline;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.rolling-count-current,
.rolling-count-leaving {
  grid-area: 1 / 1;
  justify-self: start;
  white-space: nowrap;
}

.rolling-count-current.rolled {
  animation: rolling-count-in 0.15s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.rolling-count-leaving {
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
  .rolling-count-current.rolled {
    animation: none;
  }

  .rolling-count-leaving {
    display: none;
  }
}
</style>
