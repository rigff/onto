<script setup lang="ts">
import { computed } from "vue";

import { isSettingsSegmentOpen, toggleSettingsSegment } from "../../lib/modules/settings-segments";
import Icon from "../ui/Icon.vue";

/** Сворачиваемый раздел настроек: заголовок-кнопка с шевроном и тело слота.
 *  Состояние открытости помнится в settings-segments. */
const props = defineProps<{ id: string; title: string; hint?: string }>();

const open = computed(() => isSettingsSegmentOpen(props.id));
const bodyId = computed(() => `${props.id}-body`);
</script>

<template>
  <section :id="id" class="settings-segment" :class="{ collapsed: !open }">
    <button
      class="segment-header"
      :aria-expanded="open"
      :aria-controls="bodyId"
      @click="toggleSettingsSegment(id)"
    >
      <span class="segment-text">
        <span class="segment-title">{{ title }}</span>
        <span v-if="hint" class="segment-hint">{{ hint }}</span>
      </span>
      <Icon class="segment-chevron" name="chevron" :size="14" :rotate="open ? 90 : 0" />
    </button>
    <Transition name="segment-fold">
      <div v-show="open" :id="bodyId" class="segment-body" :inert="!open">
        <div class="segment-body-inner">
          <slot />
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.settings-segment {
  display: flex;
  flex-direction: column;
}

.segment-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 4px 2px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  color: var(--text);
  transition: background-color 0.12s ease;
}

.segment-header:hover {
  background: var(--hover);
}

.segment-header:active {
  transform: scale(0.995);
}

.segment-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.segment-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.segment-hint {
  margin-top: 1px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-dim);
}

.segment-chevron {
  flex-shrink: 0;
  margin-top: 4px;
  color: var(--text-faint);
}

/* Строка сетки едет от 0fr к высоте содержимого: раздел раскрывается и
   сворачивается плавно, без прыжка вёрстки. */
.segment-body {
  display: grid;
  grid-template-rows: 1fr;
}

.segment-body-inner {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow: hidden;
  padding-top: 10px;
}

.segment-fold-enter-active,
.segment-fold-leave-active {
  transition:
    grid-template-rows 0.22s cubic-bezier(0.2, 0.9, 0.3, 1),
    opacity 0.16s ease;
}

.segment-fold-enter-from,
.segment-fold-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}

/* Дети сегментов не рисуют собственный заголовок: он у обертки. */
.segment-body :deep(.section-title),
.segment-body :deep(.section-hint) {
  display: none;
}

@media (max-width: 720px) {
  .segment-header {
    min-height: 42px;
    padding: 6px 2px;
  }

  .segment-title {
    font-size: 16px;
  }

  .segment-hint {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .segment-header:active {
    transform: none;
  }

  .segment-fold-enter-active,
  .segment-fold-leave-active {
    transition: none;
  }
}
</style>
