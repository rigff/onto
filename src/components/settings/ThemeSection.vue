<script setup lang="ts">
import { useTheme, type ThemeName } from "../../lib/composables/useTheme";
import Icon from "../ui/Icon.vue";

const { theme, setTheme } = useTheme();

/** Варианты оформления; иконка и подпись подсказывают, что получится. */
const THEME_OPTIONS: { value: ThemeName; label: string; icon: "sun" | "moon" }[] = [
  { value: "light", label: "Светлая", icon: "sun" },
  { value: "dark", label: "Темная", icon: "moon" },
];
</script>

<template>
  <section class="theme-section">
    <h2 class="section-title">Тема</h2>
    <p class="section-hint">Оформление интерфейса приложения</p>
    <div class="theme-options" role="radiogroup" aria-label="Тема интерфейса">
      <button
        v-for="option in THEME_OPTIONS"
        :key="option.value"
        class="theme-option"
        :class="{ active: theme === option.value }"
        role="radio"
        :aria-checked="theme === option.value"
        @click="setTheme(option.value)"
      >
        <Icon :name="option.icon" :size="15" />
        {{ option.label }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.theme-section {
  flex-shrink: 0;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint {
  margin: 3px 0 10px;
  font-size: 12px;
  color: var(--text-dim);
}

.theme-options {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-high);
}

.theme-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.theme-option:hover {
  color: var(--text);
}

.theme-option.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 500;
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }

  .theme-option {
    gap: 8px;
    min-height: 44px;
    padding: 10px 18px;
    font-size: 15px;
  }

  .theme-option svg {
    width: 17px;
    height: 17px;
  }
}
</style>
