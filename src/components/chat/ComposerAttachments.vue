<script setup lang="ts">
import { computed, ref } from "vue";

import type { ImageAttachment } from "../../lib/composables/useImageAttachments";
import Icon from "../ui/Icon.vue";
import ImageViewer from "./ImageViewer.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ attachments: ImageAttachment[] }>();

defineEmits<{ remove: [id: string] }>();

/** Превью вложения: клик открывает картинку целиком до отправки. */
const openedImage = ref<string | null>(null);
const gallery = computed(() => props.attachments.map((item) => item.dataUrl));
</script>

<template>
  <!-- Группа живет всегда: иначе при удалении последней миниатюры она
       исчезала бы вместе с контейнером без leave-анимации. -->
  <TransitionGroup name="attachment-pop" tag="div" class="attachments">
    <div v-for="image in attachments" :key="image.id" class="attachment">
      <button
        type="button"
        class="attachment-preview"
        v-tooltip="'Открыть изображение'"
        @click="openedImage = image.dataUrl"
      >
        <img :src="image.dataUrl" class="attachment-image" />
      </button>
      <button class="attachment-remove" v-tooltip="'Убрать'" @click="$emit('remove', image.id)">
        <Icon name="x" :size="12" />
      </button>
    </div>
  </TransitionGroup>
  <ImageViewer :src="openedImage" :gallery="gallery" alt="Вложение" @close="openedImage = null" />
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

.attachment-preview {
  display: block;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  cursor: zoom-in;
}

.attachment-preview:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.attachment-image {
  display: block;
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
  z-index: 1;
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
  /* Много вложений листаются по вертикали внутри своей зоны: лента и поле
     ввода не должны исчезать за стеной миниатюр. */
  .attachments {
    max-height: 164px;
    overflow-y: auto;
    padding: 8px 8px 0 0;
    margin: -8px -8px 0 0;
  }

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

  /* Видимая кнопка маленькая, но палец ловит ее по всей площадке 42x42. */
  .attachment-remove::before {
    content: "";
    position: absolute;
    inset: -8px;
  }

  .attachment-remove svg {
    width: 14px;
    height: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .attachment-remove,
  .attachment-pop-move {
    transition: none;
  }

  .attachment-remove:active,
  .attachment-pop-enter-from,
  .attachment-pop-leave-to {
    transform: none;
  }
}
</style>
