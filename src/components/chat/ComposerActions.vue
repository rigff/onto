<script setup lang="ts">
import { computed } from "vue";

import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  /** Идет ход: рядом с отправкой показываем стоп. */
  running: boolean;
  /** Claude еще отвечает: отправка встанет в очередь, а не уйдет сразу. */
  queueing: boolean;
  /** Отправлять нечего. */
  disabled: boolean;
  /** Отправка заблокирована (например, папка сессии удалена): причина в тултипе. */
  blockedReason?: string | null;
}>();

defineEmits<{ stop: []; send: [] }>();

const sendTip = computed<TooltipContent>(() => {
  if (props.blockedReason) {
    return { description: "Отправить сообщение", note: props.blockedReason };
  }
  if (props.disabled) {
    return { description: "Отправить сообщение", note: "Пусто: напишите текст или прикрепите файл" };
  }
  if (props.queueing) {
    return { description: "Встанет в очередь: Claude еще отвечает", keys: ["Enter"] };
  }
  return { description: "Отправить сообщение", keys: ["Enter"] };
});
const stopTip: TooltipContent = { description: "Остановить текущий ход", keys: ["Esc"] };
</script>

<template>
  <!-- TransitionGroup двигает отправку, когда рядом появляется или исчезает
       стоп: он выезжает с пружинным масштабом, а отправка уступает место. -->
  <TransitionGroup name="action-swap" tag="div" class="composer-actions">
    <button
      v-if="running"
      key="stop"
      class="stop"
      v-tooltip="stopTip"
      aria-label="Остановить"
      @click="$emit('stop')"
    >
      <Icon name="stop" :size="16" />
    </button>
    <button
      key="send"
      class="send"
      :class="{ queueing }"
      v-tooltip="sendTip"
      aria-label="Отправить"
      :disabled="disabled || Boolean(blockedReason)"
      @click="$emit('send')"
    >
      <Icon name="arrowUp" :size="18" />
    </button>
  </TransitionGroup>
</template>

<style scoped>
.composer-actions {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 10px;
  flex-shrink: 0;
}

.send,
.stop {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  align-self: flex-end;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.send {
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--accent);
}

/* Идет ответ: отправка встанет в очередь - подсказываем пунктирной рамкой. */
.send.queueing:not(:disabled) {
  border-style: dashed;
}

.send:not(:disabled):hover {
  background: var(--accent);
  color: var(--bg);
}

.send svg {
  transition: transform 0.16s ease;
}

/* Стрелка чуть приподнимается навстречу нажатию. */
.send:not(:disabled):hover svg {
  transform: translateY(-1.5px);
}

.stop {
  background: var(--danger-soft);
  border: 1px solid var(--danger);
  color: var(--danger);
}

.stop:hover {
  background: var(--danger);
  color: var(--bg);
}

.send:disabled {
  opacity: 0.4;
  cursor: default;
}

.send,
.stop {
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.2s ease,
    opacity 0.15s ease,
    transform 0.12s ease;
}

.send:not(:disabled):active,
.stop:active {
  transform: scale(0.92);
}

.action-swap-move,
.action-swap-enter-active,
.action-swap-leave-active {
  transition:
    transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1),
    opacity 0.15s ease;
}

.action-swap-enter-from,
.action-swap-leave-to {
  opacity: 0;
  transform: scale(0.55);
}

.action-swap-leave-active {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: center;
}

@media (max-width: 720px) {
  .composer-actions {
    margin-left: auto;
    gap: 8px;
  }

  /* Кнопки по 44px: минимальная удобная площадка для пальца. */
  .send,
  .stop {
    width: 44px;
    height: 44px;
  }

  .send svg,
  .stop svg {
    width: 20px;
    height: 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .send,
  .stop,
  .action-swap-move {
    transition: none;
  }

  .send:not(:disabled):active,
  .stop:active,
  .send:not(:disabled):hover svg,
  .action-swap-enter-from,
  .action-swap-leave-to {
    transform: none;
  }
}
</style>
