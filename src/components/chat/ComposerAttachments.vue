<script setup lang="ts">
import type { ImageAttachment } from "../../lib/composables/useImageAttachments";
import Icon from "../ui/Icon.vue";

defineProps<{ attachments: ImageAttachment[] }>();

defineEmits<{ remove: [id: string] }>();
</script>

<template>
  <!-- Группа живет всегда: иначе при удалении последней миниатюры она
       исчезала бы вместе с контейнером без leave-анимации. -->
  <TransitionGroup name="attachment-pop" tag="div" class="attachments">
    <div v-for="image in attachments" :key="image.id" class="attachment">
      <img :src="image.dataUrl" class="attachment-image" />
      <button class="attachment-remove" title="Убрать" @click="$emit('remove', image.id)">
        <Icon name="x" :size="12" />
      </button>
    </div>
  </TransitionGroup>
</template>

<style scoped>
.attachments {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* Пустой контейнер не занимает место в колонке композера (flex gap). */
.attachments:empty {
  display: none;
}

.attachment {
  position: relative;
}

.attachment-pop-enter-active,
.attachment-pop-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.attachment-pop-enter-from,
.attachment-pop-leave-to {
  opacity: 0;
  transform: scale(0.85);
}

.attachment-pop-move {
  transition: transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

/* Убираемая миниатюра выходит из потока: соседние плавно съезжают на место. */
.attachment-pop-leave-active {
  position: absolute;
}

.attachment-image {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid var(--border);
}

.attachment-remove {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: var(--surface-high);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.attachment-remove:hover {
  background: var(--hover-strong);
}

.attachment-remove:active {
  transform: scale(0.88);
}

@media (max-width: 720px) {
  .attachment-image {
    width: 72px;
    height: 72px;
  }

  .attachment-remove {
    top: -8px;
    right: -8px;
    width: 26px;
    height: 26px;
  }

  .attachment-remove svg {
    width: 14px;
    height: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .attachment-remove,
  .attachment-pop-move,
  .attachment-pop-enter-active,
  .attachment-pop-leave-active {
    transition: none;
  }

  .attachment-remove:active,
  .attachment-pop-enter-from,
  .attachment-pop-leave-to {
    transform: none;
  }
}
</style>
