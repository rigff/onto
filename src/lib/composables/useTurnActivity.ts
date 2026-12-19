import { computed, onBeforeUnmount, ref, watch } from "vue";

import { resolveTurnActivity, SPINNER_FRAMES } from "../modules/turn-activity";
import type { SessionTab } from "../types";

const TICK_INTERVAL_MS = 1000;
const SPINNER_INTERVAL_MS = 120;

/**
 * Живой статус хода: тикает секундами и крутит кадры спиннера, пока ход
 * идет; вне активности таймеры остановлены.
 */
export function useTurnActivity(tab: () => SessionTab) {
  const nowMs = ref(Date.now());
  const frameIndex = ref(0);
  let tickTimer: number | undefined;
  let frameTimer: number | undefined;

  const activity = computed(() => resolveTurnActivity(tab(), nowMs.value));
  const spinnerFrame = computed(
    () => SPINNER_FRAMES[frameIndex.value % SPINNER_FRAMES.length] ?? SPINNER_FRAMES[0],
  );

  function stopTimers(): void {
    if (tickTimer !== undefined) window.clearInterval(tickTimer);
    if (frameTimer !== undefined) window.clearInterval(frameTimer);
    tickTimer = undefined;
    frameTimer = undefined;
  }

  function startTimers(): void {
    stopTimers();
    nowMs.value = Date.now();
    tickTimer = window.setInterval(() => {
      nowMs.value = Date.now();
    }, TICK_INTERVAL_MS);
    frameTimer = window.setInterval(() => {
      frameIndex.value = (frameIndex.value + 1) % SPINNER_FRAMES.length;
    }, SPINNER_INTERVAL_MS);
  }

  watch(
    () => activity.value !== null,
    (active) => {
      if (active) startTimers();
      else stopTimers();
    },
    { immediate: true },
  );
  onBeforeUnmount(stopTimers);

  return { activity, spinnerFrame };
}
