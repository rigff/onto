<script setup lang="ts">
import { computed, ref } from "vue";

import { modelCatalog } from "../../lib/modules/models";
import { changeModel, warmUpSession } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

const props = defineProps<{ tab: SessionTab }>();
const open = ref(false);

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
    <button class="model-button" title="Сменить модель" @click="toggle">
      <span class="model-name">{{ tab.model ?? "модель" }}</span>
      <Icon name="chevron" :size="12" :rotate="90" />
    </button>
    <div v-if="open" class="model-backdrop" @click="open = false" />
    <div v-if="open" class="model-menu">
      <p v-if="modelCatalog.length === 0" class="model-empty">Загрузка списка моделей...</p>
      <button
        v-for="model in modelCatalog"
        :key="model.value"
        class="model-item"
        :class="{ active: model.value === currentValue }"
        @click="choose(model.value)"
      >
        <span class="model-item-name">{{ model.displayName }}</span>
        <span v-if="model.description" class="model-item-desc">{{ model.description }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.model-switcher {
  position: relative;
}

.model-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--text-faint);
  font-size: 12px;
  white-space: nowrap;
}

.model-button:hover {
  background: var(--hover);
  border-color: var(--border);
  color: var(--text);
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
</style>
