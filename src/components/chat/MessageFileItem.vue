<script setup lang="ts">
import { computed } from "vue";

import type { MessageFileEntry, MessageFileOrigin } from "../../lib/modules/message-files";
import type { MessageFilesView } from "../../lib/modules/message-files-settings";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  file: MessageFileEntry;
  view: MessageFilesView;
  selected: boolean;
  pathCopied: boolean;
  canReveal: boolean;
}>();

defineEmits<{ toggle: []; copyPath: []; reveal: [] }>();

const ORIGIN_LABELS: Record<MessageFileOrigin, string> = {
  edited: "изменен",
  read: "прочитан",
  mentioned: "упомянут",
};

const originLabel = computed(() => ORIGIN_LABELS[props.file.origin]);

const subtitle = computed(() => {
  const tools = props.file.tools.length > 0 ? ` · ${props.file.tools.join(", ")}` : "";
  if (props.view === "list") {
    const directory = props.file.directory ? `${props.file.directory} · ` : "";
    return `${directory}${originLabel.value}${tools}`;
  }
  return props.file.directory ? `${props.file.directory} · ${originLabel.value}` : originLabel.value;
});

const title = computed(() => {
  const tools = props.file.tools.length > 0 ? ` · ${props.file.tools.join(", ")}` : "";
  return `${props.file.absolutePath || props.file.path}${tools}`;
});
</script>

<template>
  <li
    class="file-item"
    :class="[`view-${view}`, { selected }]"
    :title="title"
    @click="$emit('toggle')"
  >
    <span class="file-mark">
      <input
        class="file-check"
        type="checkbox"
        :checked="selected"
        :aria-label="`Выбрать ${file.name}`"
        @click.stop
        @change="$emit('toggle')"
      />
      <span class="file-icon"><Icon name="file" :size="16" /></span>
    </span>
    <span class="file-info">
      <span class="file-name">{{ file.name }}</span>
      <span class="file-sub">{{ subtitle }}</span>
    </span>
    <span class="file-actions">
      <button
        class="file-action"
        :class="{ copied: pathCopied }"
        :title="pathCopied ? 'Путь скопирован' : 'Копировать путь'"
        :aria-label="`Копировать путь ${file.path}`"
        @click.stop="$emit('copyPath')"
      >
        <Icon :name="pathCopied ? 'check' : 'copy'" :size="14" />
      </button>
      <button
        v-if="canReveal"
        class="file-action"
        title="Открыть папку с файлом"
        :aria-label="`Открыть папку с файлом ${file.name}`"
        @click.stop="$emit('reveal')"
      >
        <Icon name="folderOpen" :size="14" />
      </button>
    </span>
  </li>
</template>

<style scoped>
.file-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.file-item.view-tiles {
  padding: 8px 10px;
}

.file-item.view-list {
  padding: 6px 9px;
  border-radius: 8px;
}

.file-item:hover {
  background: var(--hover);
  border-color: var(--border-strong);
}

/* Выбранное: нейтральный фон, синяя рамка и галочка - без заливки всей карточки. */
.file-item.selected {
  border-color: var(--accent-border);
  background: var(--hover);
}

.file-item.selected:hover {
  border-color: var(--accent);
}

/* Слот маркера: в покое иконка, при наведении/выборе чекбокс на том же месте,
   поэтому слева нет пустого поля и верстка не прыгает. */
.file-mark {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 30px;
}

.view-list .file-mark {
  height: 26px;
}

.file-icon {
  position: absolute;
  inset: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-dim);
  opacity: 1;
  transition: opacity 0.15s ease;
}

.file-check {
  position: absolute;
  inset: 0;
  z-index: 1;
  appearance: none;
  -webkit-appearance: none;
  width: 16px;
  height: 16px;
  margin: auto;
  border: 1.5px solid var(--text-faint);
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}

.file-item:hover .file-check,
.file-item.selected .file-check,
.file-check:focus-visible {
  opacity: 1;
}

.file-item:hover .file-icon,
.file-item.selected .file-icon,
.file-check:focus-visible + .file-icon {
  opacity: 0;
}

.file-check:hover {
  border-color: var(--accent);
}

.file-check:checked {
  border-color: var(--accent-fill);
  background: var(--accent-fill) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill='none' stroke='white' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round' d='M3.5 8.5l3 3 6-6.5'/%3E%3C/svg%3E") center / 11px 11px no-repeat;
}

.file-check:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.file-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.file-name {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.view-list .file-name {
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 400;
}

.file-sub {
  overflow: hidden;
  color: var(--text-dim);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Действия строки лежат поверх правого края только при наведении/выборе,
   в покое текст занимает всю ширину карточки. */
.file-actions {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding-left: 18px;
  border-radius: 8px;
  background: linear-gradient(90deg, transparent 0, var(--hover) 18px, var(--hover) 100%);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.file-item:hover .file-actions,
.file-item.selected .file-actions,
.file-item:focus-within .file-actions {
  opacity: 1;
  pointer-events: auto;
}

.file-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  transition: color 0.15s ease, background-color 0.15s ease;
}

.file-action:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.file-action.copied {
  color: var(--green);
}

.file-action:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px var(--accent);
}

@media (prefers-reduced-motion: reduce) {
  .file-item,
  .file-icon,
  .file-check,
  .file-actions,
  .file-action {
    transition: none;
  }
}

@media (max-width: 720px) {
  .file-mark {
    width: 24px;
    height: 34px;
  }

  /* На тач нет ховера: чекбокс виден всегда на месте иконки, действия в потоке. */
  .file-item .file-check {
    width: 20px;
    height: 20px;
    opacity: 1;
  }

  .file-item .file-icon {
    display: none;
  }

  .file-name {
    font-size: 14px;
  }

  .view-list .file-name {
    font-size: 13px;
  }

  .file-actions {
    position: static;
    transform: none;
    padding-left: 0;
    background: none;
    opacity: 1;
    pointer-events: auto;
  }

  .file-action {
    width: 42px;
    height: 42px;
  }
}
</style>
