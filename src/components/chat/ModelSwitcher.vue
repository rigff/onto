<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useMenuNavigation } from "../../lib/composables/useMenuNavigation";
import { modelCatalog } from "../../lib/modules/models";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { changeModel, warmUpSession } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();
const open = ref(false);
const triggerElement = ref<HTMLElement | null>(null);
const menuElement = ref<HTMLElement | null>(null);
const { onMenuKeydown } = useMenuNavigation({
  open,
  menu: menuElement,
  trigger: triggerElement,
  itemSelector: ".model-item",
  activeSelector: ".model-item.active",
});

// Открытое меню - верхний оверлей: Esc закрывает его, а не прерывает ход.
let disposeOverlay: (() => void) | null = null;
watch(open, (value) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (value) disposeOverlay = registerOverlay(() => { open.value = false; });
});
onBeforeUnmount(() => disposeOverlay?.());

/** Текущее значение для подсветки: явный выбор или resolved-имя из шапки. */
const currentValue = computed(
  () =>
    props.tab.modelChoice ??
    modelCatalog.value.find((model) => model.resolvedModel === props.tab.model)?.value ??
    "",
);

function toggle(): void {
  open.value = !open.value;
  // Список моделей приходит в ответе initialize: если процесса еще нет,
  // будим его, чтобы меню наполнилось.
  if (open.value && modelCatalog.value.length === 0) {
    void warmUpSession(props.tab.id);
  }
}

function choose(value: string): void {
  open.value = false;
  void changeModel(props.tab.id, value);
}
</script>

<template>
  <div class="model-switcher">
    <button
      ref="triggerElement"
      class="model-button"
      v-tooltip="`Модель: ${tab.model ?? 'не выбрана'} · клик - сменить`"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="`Модель: ${tab.model ?? 'не выбрана'}`"
      @click="toggle"
    >
      <span class="model-name">{{ tab.model ?? "модель" }}</span>
      <Icon name="chevron" :size="12" :rotate="open ? 270 : 90" />
    </button>
    <div v-if="open" class="model-backdrop" @click="open = false" />
    <Transition name="menu-pop">
      <div
        v-if="open"
        ref="menuElement"
        class="model-menu"
        role="menu"
        aria-label="Выбор модели"
        @keydown="onMenuKeydown"
      >
        <p v-if="modelCatalog.length === 0" class="model-empty">Загрузка списка моделей...</p>
        <button
          v-for="model in modelCatalog"
          :key="model.value"
          class="model-item"
          role="menuitemradio"
          :aria-checked="model.value === currentValue"
          :class="{ active: model.value === currentValue }"
          @click="choose(model.value)"
        >
          <span class="model-item-name">{{ model.displayName }}</span>
          <span v-if="model.description" class="model-item-desc">{{ model.description }}</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.model-switcher {
  position: relative;
}

/* Чип модели той же высоты и формы, что чип ветки слева: оба - машинные
   значения шапки и набраны одним моноширинным шрифтом. */
.model-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 10px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 10px;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.model-button:hover {
  background: var(--hover);
  border-color: var(--border);
  color: var(--text);
}

.model-name {
  font-family: var(--mono);
}

.model-button:active {
  transform: scale(0.96);
}

.model-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

.model-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: 320px;
  padding: 4px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 41;
  transform-origin: top right;
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

.model-empty {
  margin: 0;
  padding: 8px 10px;
  color: var(--text-faint);
  font-size: 12px;
}

.model-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 7px 10px;
  background: transparent;
  border: none;
  border-radius: 8px;
  text-align: left;
  transition: background-color 0.12s ease;
}

.model-item:hover {
  background: var(--hover);
}

.model-item.active {
  background: var(--accent-soft);
}

.model-item-name {
  color: var(--text);
  font-size: 13px;
}

.model-item.active .model-item-name {
  color: var(--accent);
}

.model-item-desc {
  color: var(--text-faint);
  font-size: 11px;
}

@media (max-width: 720px) {
  .model-button {
    min-height: 42px;
    padding: 8px 10px;
    gap: 4px;
    border-radius: 10px;
    font-size: 13px;
  }

  .model-button svg {
    width: 13px;
    height: 13px;
  }

  /* Длинное имя модели уступает место заголовку сессии. */
  .model-name {
    max-width: 76px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .model-menu {
    width: min(320px, calc(var(--viewport-w, 100vw) - 24px));
    padding: 6px;
    border-radius: 14px;
  }

  .model-item {
    padding: 11px 12px;
    border-radius: 10px;
  }

  .model-item-name {
    font-size: 15px;
  }

  .model-item-desc {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .model-button:active {
    transform: none;
  }

  .menu-pop-enter-from,
  .menu-pop-leave-to {
    transform: none;
  }
}
</style>
