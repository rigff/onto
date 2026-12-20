// Живой статус хода: раз в секунду обновляет прошедшее время, пока ход идет;
// вне активности таймер остановлен. Спиннер вращается чистым CSS в TurnStatus.

import { computed, onBeforeUnmount, ref, watch } from "vue";

import { resolveTurnActivity } from "../modules/turn-activity";
import type { SessionTab } from "../types";

const TICK_INTERVAL_MS = 1000;

export function useTurnActivity(tab: () => SessionTab) {
  const nowMs = ref(Date.now());
  let tickTimer: number | undefined;

  const activity = computed(() => resolveTurnActivity(tab(), nowMs.value));

  function stopTimer(): void {
    if (tickTimer !== undefined) window.clearInterval(tickTimer);
    tickTimer = undefined;
  }

  watch(
    () => activity.value !== null,
    (active) => {
      if (!active) {
        stopTimer();
        return;
      }
      nowMs.value = Date.now();
      stopTimer();
      tickTimer = window.setInterval(() => {
        nowMs.value = Date.now();
      }, TICK_INTERVAL_MS);
    },
    { immediate: true },
  );

  onBeforeUnmount(stopTimer);

  return { activity };
}
