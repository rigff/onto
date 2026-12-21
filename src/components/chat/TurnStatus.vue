<script setup lang="ts">
import { useTurnActivity } from "../../lib/composables/useTurnActivity";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

const props = defineProps<{ tab: SessionTab }>();

const { activity } = useTurnActivity(() => props.tab);
</script>

<template>
  <span v-if="activity" class="turn-status" :class="`phase-${activity.phase}`" role="status">
    <span class="turn-spinner" :class="{ waiting: activity.phase === 'waiting' }" aria-hidden="true">
      <Icon class="turn-spinner-icon" name="asterisk" :size="13" />
    </span>
    <Transition name="turn-text" mode="out-in">
      <span :key="`${activity.label}|${activity.phase}`" class="turn-text">
        <span class="turn-label" :title="activity.label">{{ activity.label }}</span>
        <span class="turn-meta">{{ activity.elapsedLabel }} · {{ activity.phaseLabel }}</span>
      </span>
    </Transition>
  </span>
</template>

<style scoped>
.turn-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--accent);
  font-weight: 500;
}

/* Ожидание решения пользователя: спокойный янтарный статус вместо синего. */
.turn-status.phase-waiting {
  color: var(--warning);
}

/* SVG-звездочка симметрична относительно центра viewBox: вращение идет
   строго вокруг своей оси, без смещения шрифтовых метрик. */
.turn-spinner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.turn-spinner-icon {
  transform-origin: 50% 50%;
  animation: spinner-turn 1.5s linear infinite;
}

.turn-spinner.waiting .turn-spinner-icon {
  animation: waiting-pulse 2.2s ease-in-out infinite;
}

@keyframes spinner-turn {
  to {
    transform: rotate(360deg);
  }
}

@keyframes waiting-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}

.turn-text {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.turn-label {
  min-width: 0;
  max-width: 34ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.turn-meta {
  flex-shrink: 0;
  color: var(--text-faint);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Быстрый crisp-переход без наложения: старый текст гаснет, новый появляется. */
.turn-text-leave-active {
  transition: opacity 0.07s ease;
}

.turn-text-enter-active {
  transition: opacity 0.12s ease;
}

.turn-text-enter-from,
.turn-text-leave-to {
  opacity: 0;
}

/* В узкой колонке мета уступает место главной подписи статуса: время и
   фаза не должны сжимать «Жду вашего решения» до нуля. */
@container (max-width: 540px) {
  .turn-meta {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .turn-spinner-icon,
  .turn-spinner.waiting .turn-spinner-icon {
    animation: none;
  }

  .turn-spinner.waiting {
    opacity: 0.85;
  }

  .turn-text-enter-active,
  .turn-text-leave-active {
    transition: none;
  }
}
</style>
