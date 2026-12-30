<script setup lang="ts">
import { computed, ref } from "vue";

import { describeMessageOrigin } from "../../lib/modules/client-info";
import { formatClock } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ImageViewer from "./ImageViewer.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{
  message: DisplayMessage;
  fresh?: boolean;
  /** Причина, по которой откат сейчас недоступен (идет ход); null - можно. */
  rollbackReason?: string | null;
}>();
const emit = defineEmits<{ rollback: []; review: [] }>();

const openedImage = ref<string | null>(null);
/** Метка удаленного отправителя: подпись устройства и подсказка с адресом. */
const origin = computed(() =>
  props.message.origin ? describeMessageOrigin(props.message.origin) : null,
);
</script>

<template>
  <div class="user-message" :class="{ fresh }">
    <div class="bubble">
      <div v-if="message.images?.length" class="images">
        <button
          v-for="(source, index) in message.images"
          :key="index"
          class="image-button"
          v-tooltip="'Открыть изображение на весь экран'"
          @click="openedImage = source"
        >
          <img :src="source" class="image" alt="Вложение" />
        </button>
      </div>
      <div v-if="message.text" class="text">{{ message.text }}</div>
    </div>
    <div v-if="origin || message.timestampMs || message.checkpointId" class="message-meta">
      <button
        v-if="message.checkpointId"
        class="review-button"
        type="button"
        :disabled="message.checkpointChanged === false"
        v-tooltip="
          message.checkpointChanged === false
            ? 'За этот ход файлы не менялись: показывать нечего'
            : 'Показать, что изменилось в файлах за этот ход'
        "
        @click="emit('review')"
      >
        <Icon class="row-icon" name="file" :size="11" />
        Что изменилось
      </button>
      <button
        v-if="message.checkpointId"
        class="rollback-button"
        type="button"
        :disabled="Boolean(rollbackReason)"
        v-tooltip="rollbackReason || 'Вернуть файлы папки к состоянию до этого сообщения'"
        @click="emit('rollback')"
      >
        <Icon class="row-icon" name="undo" :size="11" />
        Откатить ход
      </button>
      <span v-if="origin" class="origin-chip" v-tooltip="origin.title">
        <Icon name="smartphone" :size="11" />
        {{ origin.label }}
      </span>
      <span v-if="message.timestampMs" class="message-time">{{ formatClock(message.timestampMs) }}</span>
    </div>
    <ImageViewer :src="openedImage" :gallery="message.images" alt="Вложение" @close="openedImage = null" />
  </div>
</template>

<style scoped>
.user-message {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

/* Свежее свое сообщение мягко подъезжает снизу, а не возникает рывком. */
.user-message.fresh {
  transform-origin: right bottom;
  animation: user-message-in 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
}

@keyframes user-message-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.message-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Метка удаленного устройства у сообщения: видно, что писали не с хоста. */
.origin-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.5;
}

.origin-chip svg {
  width: 11px;
  height: 11px;
}

.message-time {
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/* Кнопки у сообщения (ревью и откат) появляются при наведении на сообщение
   или фокусе с клавиатуры; на тач-экране видны всегда. Место в строке
   зарезервировано, поэтому метка времени не прыгает. */
.rollback-button,
.review-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.5;
  opacity: 0;
  pointer-events: none;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease,
    opacity 0.12s ease;
}

/* Появляются только при наведении на сам пузырь или строку под ним (там,
   где кнопки и живут), а не на всю ширину ленты. */
.user-message:has(.bubble:hover) .rollback-button,
.user-message:has(.bubble:hover) .review-button,
.user-message:has(.message-meta:hover) .rollback-button,
.user-message:has(.message-meta:hover) .review-button,
.user-message:focus-within .rollback-button,
.user-message:focus-within .review-button,
.rollback-button:focus-visible,
.review-button:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

.rollback-button:hover:not(:disabled),
.review-button:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-high);
  border-color: var(--border);
}

.rollback-button:disabled,
.review-button:disabled {
  cursor: default;
}

/* Недоступные действия (идет ход или ход ничего не менял) тоже прячутся до
   наведения и показываются приглушенно-серыми, как и обычный откат. */
.user-message:has(.bubble:hover) .rollback-button:disabled,
.user-message:has(.bubble:hover) .review-button:disabled,
.user-message:has(.message-meta:hover) .rollback-button:disabled,
.user-message:has(.message-meta:hover) .review-button:disabled,
.user-message:focus-within .rollback-button:disabled,
.user-message:focus-within .review-button:disabled {
  opacity: 0.45;
}

.bubble {
  max-width: 72%;
  padding: 9px 14px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 16px 16px 4px 16px;
}

.images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.images + .text {
  margin-top: 8px;
}

.image-button {
  display: inline-flex;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  cursor: zoom-in;
}

.image-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.image {
  max-width: 260px;
  max-height: 260px;
  border-radius: 8px;
  border: 1px solid var(--border);
}

.text {
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 720px) {
  .bubble {
    max-width: 88%;
    padding: 10px 14px;
  }

  .message-time {
    font-size: 12px;
  }

  .rollback-button,
  .review-button {
    min-height: 42px;
    padding: 6px 10px;
    font-size: 12px;
    opacity: 1;
    pointer-events: auto;
  }

  .rollback-button:disabled,
  .review-button:disabled {
    opacity: 0.45;
  }

  .rollback-button svg,
  .review-button svg {
    width: 12px;
    height: 12px;
  }

  .origin-chip {
    padding: 2px 8px;
    font-size: 12px;
  }

  .origin-chip svg {
    width: 12px;
    height: 12px;
  }

  .image {
    max-width: 200px;
    max-height: 200px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .user-message.fresh {
    animation: none;
  }
}
</style>
