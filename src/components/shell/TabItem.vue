<script setup lang="ts">
import { computed } from "vue";

import { hasComposerDraft } from "../../lib/modules/composer-drafts";
import { isAutonomyActive } from "../../lib/modules/autonomy";
import { TAB_STATUS_LABELS, tabStatus } from "../../lib/modules/tab-status";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab; active: boolean }>();

const emit = defineEmits<{ activate: []; close: []; pin: [] }>();

/** Средняя кнопка мыши по вкладке закрывает ее, как в браузере. */
function onAuxClick(event: MouseEvent): void {
  if (event.button !== 1) return;
  event.preventDefault();
  emit("close");
}

const status = computed(() => tabStatus(props.tab));
const hasDraft = computed(() => hasComposerDraft(props.tab.id));
const autonomous = computed(() => isAutonomyActive(props.tab.id));

/** Подсказка: имя, пометка просмотра и что происходит в сессии сейчас. */
const tooltip = computed(() => {
  const preview = props.tab.pinned ? "" : " (просмотр: закроется при переходе)";
  const draft = hasDraft.value ? " · есть черновик" : "";
  const auto = autonomous.value ? " · автопилот активен" : "";
  return `${props.tab.title}${preview} · ${TAB_STATUS_LABELS[status.value]}${draft}${auto}`;
});
</script>

<template>
  <div class="tab" :class="{ active, preview: !tab.pinned }" v-tooltip="tooltip" @auxclick="onAuxClick">
    <button
      class="tab-main"
      :aria-current="active ? 'page' : undefined"
      @click="$emit('activate')"
    >
      <span class="tab-dot" :class="status" aria-hidden="true" />
      <span class="tab-title">{{ tab.title }}</span>
      <span
        v-if="autonomous"
        class="tab-auto"
        role="img"
        aria-label="Автопилот активен"
      >
        <Icon name="autopilot" :size="11" />
      </span>
      <span class="sr-only">{{ TAB_STATUS_LABELS[status] }}</span>
    </button>
    <span
      v-if="hasDraft && !active"
      class="tab-draft"
      role="img"
      aria-label="Есть неотправленный черновик"
      v-tooltip="'Есть неотправленный черновик'"
    >
      <Icon name="pencil" :size="11" />
    </span>
    <button
      v-if="!tab.pinned"
      class="tab-pin"
      :aria-label="`Закрепить вкладку «${tab.title}»`"
      v-tooltip="'Закрепить вкладку: не закроется при переходе'"
      @click.stop="$emit('pin')"
    >
      <Icon name="pin" :size="12" />
    </button>
    <button
      class="tab-close"
      :aria-label="`Закрыть вкладку «${tab.title}»`"
      v-tooltip="'Закрыть сессию'"
      @click.stop="$emit('close')"
    >
      <Icon name="x" :size="12" />
    </button>
  </div>
</template>

<style scoped>
.tab {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 12px;
  background: transparent;
  color: var(--text-dim);
  white-space: nowrap;
  max-width: 240px;
  min-width: 0;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.tab:hover {
  background: var(--hover-strong);
}

/* Фокус с клавиатуры: кольцо внутрь пилюли, не вокруг всей строки. */
.tab:has(:focus-visible) {
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.tab-main,
.tab-close,
.tab-pin {
  background: transparent;
  border: none;
  color: inherit;
}

.tab-main:focus-visible,
.tab-close:focus-visible,
.tab-pin:focus-visible {
  outline: none;
}

.tab-main {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px 6px 12px;
  min-width: 0;
  white-space: nowrap;
}

.tab.active {
  background: var(--tab-active-bg);
  color: var(--text);
  box-shadow: var(--tab-active-shadow);
}

.tab.active:has(:focus-visible) {
  box-shadow: var(--tab-active-shadow), inset 0 0 0 1px var(--accent-border);
}

/* Вкладка, открытая только посмотреть: закроется при переходе. */
.tab.preview .tab-title {
  font-style: italic;
}

.tab-dot {
  position: relative;
  top: 1px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-faint);
  flex-shrink: 0;
}

.tab-dot.working {
  background: var(--accent);
}

/* Мягко пульсирует только активная вкладка; у остальных точка статична. */
.tab.active .tab-dot.working {
  animation: pulse 2.2s ease-in-out infinite;
}

/* Сессия ждет ответа на вопрос или разрешение: спокойный заметный пульс. */
.tab-dot.question {
  background: var(--warning);
  animation: pulse 2.4s ease-in-out infinite;
}

.tab-dot.done {
  background: var(--green);
}

.tab-dot.error {
  background: var(--danger);
}

.tab-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Автопилот активен: маленький значок play в круге рядом с именем. */
.tab-auto {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--accent);
}

/* Черновик в неактивной вкладке: карандаш рядом с крестиком, чтобы текст
   не потерялся, когда поле ввода показывает другую сессию. */
.tab-draft {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--text-faint);
}

.tab-close,
.tab-pin {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--text-faint);
  border-radius: 8px;
  /* Мишень 24x24: вкладку удобно закрыть, не целясь в сам крестик. */
  padding: 6px;
}

.tab-pin {
  margin: -2px 0 -2px -4px;
  background: transparent;
  border: none;
}

.tab-pin:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.tab-pin:active {
  transform: scale(0.88);
}

.tab-close {
  margin: -2px 1px -2px -2px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
}

.tab-close:hover {
  background: var(--hover-strong);
  color: var(--text);
}

.tab-close:active {
  transform: scale(0.88);
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

@media (max-width: 720px) {
  .tab {
    min-height: 42px;
    max-width: 190px;
    border-radius: 13px;
    font-size: 15px;
  }

  .tab-main {
    min-height: 42px;
    padding: 9px 4px 9px 12px;
    gap: 8px;
  }

  .tab-dot {
    width: 9px;
    height: 9px;
  }

  /* Крестик и кнопка закрепления крупнее пальца ради: площадка 42x42. */
  .tab-close,
  .tab-pin {
    padding: 15px;
    border-radius: 10px;
  }

  .tab-close {
    margin: -12px 0;
  }

  .tab-pin {
    margin: -12px 0;
  }

  .tab-close svg,
  .tab-pin svg {
    width: 15px;
    height: 15px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tab-close:active,
  .tab-pin:active {
    transform: none;
  }

  .tab.active .tab-dot.working,
  .tab-dot.question {
    animation: none;
  }
}
</style>
