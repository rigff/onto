<script setup lang="ts">
import { setShowMessageFiles, showMessageFiles } from "../../lib/modules/message-files-settings";

function onToggle(event: Event): void {
  setShowMessageFiles(event.target instanceof HTMLInputElement && event.target.checked);
}
</script>

<template>
  <section class="message-files-section">
    <h2 class="section-title">Файлы в сообщениях</h2>
    <p class="section-hint">Сворачиваемый список файлов под ответами агента: фильтр источника и вид списка - внутри блока</p>

    <label class="toggle-row">
      <span class="toggle-info">
        <span class="toggle-title">Показывать список файлов</span>
        <span class="toggle-hint">Под ответом агента, если в нем есть файлы из действий или текста</span>
      </span>
      <input class="toggle-input" type="checkbox" :checked="showMessageFiles" @change="onToggle" />
      <span class="toggle-switch" aria-hidden="true" />
    </label>
  </section>
</template>

<style scoped>
.message-files-section {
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

.toggle-row {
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
  .section-title {
    font-size: 16px;
  }

  .section-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }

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
