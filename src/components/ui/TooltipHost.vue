<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { TOOLTIP_ID, tooltipState } from "../../lib/modules/tooltip";
import { layoutTooltip, type TooltipLayout } from "../../lib/modules/tooltip-position";

/** Одна плашка подсказки на все приложение: стиль shadcn/ui - инверсная
 *  поверхность, радиус 8px, 12px текст, стрелка и мягкое появление.
 *  Структурная подсказка рисует заголовок, описание, пункты, клавиши и
 *  примечание (причину недоступности). */
const content = ref<HTMLElement | null>(null);
const layout = ref<TooltipLayout | null>(null);
const model = computed(() => tooltipState.request?.content ?? null);
const rich = computed(() => {
  const value = model.value;
  if (!value) return false;
  return Boolean(
    value.title || value.lines?.length || value.keys?.length || value.note || value.description?.includes("\n"),
  );
});

/** Масштаб интерфейса задан CSS zoom на корне: координаты окна приходят
 *  уже умноженными на него, а размеры плашки и style.left/top - нет. */
function currentZoom(): number {
  const raw = Number.parseFloat(getComputedStyle(document.documentElement).zoom);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function position(): void {
  const request = tooltipState.request;
  const element = content.value;
  if (!request || !element) return;
  const zoom = currentZoom();
  const anchor = request.anchor;
  layout.value = layoutTooltip(
    {
      left: anchor.left / zoom,
      top: anchor.top / zoom,
      right: anchor.right / zoom,
      bottom: anchor.bottom / zoom,
      width: anchor.width / zoom,
      height: anchor.height / zoom,
    },
    { width: element.offsetWidth, height: element.offsetHeight },
    { width: window.innerWidth / zoom, height: window.innerHeight / zoom },
  );
}

watch(
  () => tooltipState.request,
  async (request) => {
    if (!request) {
      layout.value = null;
      return;
    }
    await nextTick();
    position();
  },
);
</script>

<template>
  <Teleport to="body">
    <Transition name="tooltip-pop">
      <div
        v-if="tooltipState.request"
        :id="TOOLTIP_ID"
        ref="content"
        class="tooltip-content"
        :class="{ rich }"
        :data-side="layout?.side ?? 'top'"
        :style="
          layout
            ? {
                left: `${layout.left}px`,
                top: `${layout.top}px`,
                '--tooltip-arrow-left': `${layout.arrowLeft}px`,
              }
            : undefined
        "
        role="tooltip"
      >
        <template v-if="model">
          <p v-if="model.title" class="tooltip-title">{{ model.title }}</p>
          <p v-if="model.description" class="tooltip-description">{{ model.description }}</p>
          <ul v-if="model.lines?.length" class="tooltip-lines">
            <li v-for="(line, index) in model.lines" :key="index">{{ line }}</li>
          </ul>
          <p v-if="model.note" class="tooltip-note">{{ model.note }}</p>
          <p v-if="model.keys?.length" class="tooltip-keys">
            <kbd v-for="key in model.keys" :key="key">{{ key }}</kbd>
          </p>
        </template>
        <span class="tooltip-arrow" aria-hidden="true" />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.tooltip-content {
  position: fixed;
  z-index: 300;
  width: fit-content;
  max-width: min(280px, calc(var(--viewport-w, 100vw) - 16px));
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--text);
  color: var(--bg);
  font-family: var(--font);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  text-wrap: balance;
  box-shadow: var(--shadow);
  pointer-events: none;
  transform-origin: center bottom;
}

.tooltip-content.rich {
  max-width: min(320px, calc(var(--viewport-w, 100vw) - 16px));
  padding: 8px 11px;
  line-height: 1.4;
  text-wrap: wrap;
}

.tooltip-title {
  margin: 0;
  font-weight: 600;
}

.tooltip-description {
  margin: 0;
  white-space: pre-line;
}

.tooltip-content.rich .tooltip-title + .tooltip-description {
  margin-top: 3px;
  font-weight: 400;
  opacity: 0.88;
}

.tooltip-lines {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 5px 0 0;
  padding: 0;
  list-style: none;
  font-weight: 400;
}

.tooltip-lines li {
  position: relative;
  padding-left: 11px;
  white-space: pre-line;
  opacity: 0.92;
}

.tooltip-lines li::before {
  content: "";
  position: absolute;
  left: 2px;
  top: 0.55em;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.6;
}

.tooltip-note {
  margin: 6px 0 0;
  padding-left: 7px;
  border-left: 2px solid currentColor;
  font-weight: 500;
  white-space: pre-line;
}

.tooltip-keys {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 6px 0 0;
}

.tooltip-keys kbd {
  padding: 1px 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--bg) 16%, transparent);
  font-family: var(--mono);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.4;
}

.tooltip-content[data-side="bottom"] {
  transform-origin: center top;
}

.tooltip-arrow {
  position: absolute;
  left: var(--tooltip-arrow-left, 50%);
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: var(--text);
  transform: translateX(-50%) rotate(45deg);
}

.tooltip-content[data-side="top"] .tooltip-arrow {
  bottom: -4px;
}

.tooltip-content[data-side="bottom"] .tooltip-arrow {
  top: -4px;
}

.tooltip-pop-enter-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}

.tooltip-pop-leave-active {
  transition:
    opacity 0.1s ease,
    transform 0.1s ease;
}

.tooltip-pop-enter-from,
.tooltip-pop-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

@media (prefers-reduced-motion: reduce) {
  .tooltip-pop-enter-active,
  .tooltip-pop-leave-active {
    transition: opacity 0.1s ease;
  }

  .tooltip-pop-enter-from,
  .tooltip-pop-leave-to {
    transform: none;
  }
}
</style>
