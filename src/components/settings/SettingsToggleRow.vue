<script setup lang="ts">
/** Строка настройки с тумблером: заголовок, пояснение и переключатель. */
defineProps<{
  title: string;
  hint: string;
  checked: boolean;
}>();

const emit = defineEmits<{
  change: [checked: boolean];
}>();

function onChange(event: Event): void {
  emit("change", event.target instanceof HTMLInputElement && event.target.checked);
}
</script>

<template>
  <label class="toggle-row">
    <span class="toggle-info">
      <span class="toggle-title">{{ title }}</span>
      <span class="toggle-hint">{{ hint }}</span>
    </span>
    <input class="toggle-input" type="checkbox" :checked="checked" @change="onChange" />
    <span class="toggle-switch" aria-hidden="true" />
  </label>
</template>

<style scoped>
.toggle-row {
  /* Скрытый чекбокс позиционируется внутри строки: без своего containing
     block он привязывался к области сессии, вылезал из прокрутки настроек и
     фокус при клике прокручивал всю панель настроек вверх. */
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  cursor: pointer;
}

.toggle-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.toggle-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.toggle-hint {
  font-size: 12px;
  color: var(--text-dim);
}

.toggle-input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.toggle-switch {
  position: relative;
  flex-shrink: 0;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: var(--border-strong);
  transition: background-color 0.15s ease;
}

.toggle-switch::after {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.toggle-input:checked + .toggle-switch {
  background: var(--accent);
}

.toggle-input:checked + .toggle-switch::after {
  transform: translateX(16px);
}

.toggle-input:focus-visible + .toggle-switch {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .toggle-switch,
  .toggle-switch::after {
    transition: none;
  }
}

@media (max-width: 720px) {
  .toggle-row {
    padding: 12px 14px;
  }

  .toggle-title {
    font-size: 15px;
  }

  .toggle-hint {
    font-size: 13px;
  }

  .toggle-switch {
    width: 44px;
    height: 26px;
  }

  .toggle-switch::after {
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
  }

  .toggle-input:checked + .toggle-switch::after {
    transform: translateX(18px);
  }
}
</style>
