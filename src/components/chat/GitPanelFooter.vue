<script setup lang="ts">
import { computed } from "vue";

import type { GitPushState } from "../../lib/modules/git-push-state";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Нижняя панель действий git: обновить (иконка), коммит файлов сессии и
 *  пуш ветки с числом коммитов; недоступные действия объясняют причину. */
const props = defineProps<{
  refreshing: boolean;
  commitAvailable: boolean;
  commitDisabled: boolean;
  commitTitle: string;
  push: GitPushState;
  /** Stash доступен (идет ход работы: есть правки или записи stash). */
  stashAvailable: boolean;
  stashCount: number;
  stashOpen: boolean;
}>();
const emit = defineEmits<{ refresh: []; commit: []; push: []; stash: [] }>();

const stashTitle = computed<TooltipContent>(() => {
  if (props.stashOpen) return { title: "Stash", description: "Скрыть панель stash" };
  if (props.stashCount > 0) {
    return { title: "Stash", description: `Записей: ${props.stashCount}`, note: "Клик - открыть панель" };
  }
  return { title: "Stash", description: "Спрятать текущие правки, чтобы вернуться к ним позже" };
});
</script>

<template>
  <div class="git-pop-actions">
    <button
      class="git-icon-action"
      data-git-action="refresh"
      type="button"
      :disabled="props.refreshing"
      v-tooltip="props.refreshing ? 'Обновляю состояние git...' : 'Обновить состояние git'"
      aria-label="Обновить состояние git"
      @click="emit('refresh')"
    >
      <Icon :class="{ spinning: props.refreshing }" name="refresh" :size="13" />
    </button>
    <button
      v-if="props.stashAvailable"
      class="git-icon-action git-stash-toggle"
      :class="{ active: props.stashOpen }"
      data-git-action="stash"
      type="button"
      :aria-expanded="props.stashOpen"
      v-tooltip="stashTitle"
      aria-label="Stash"
      @click="emit('stash')"
    >
      <Icon name="stash" :size="13" />
      <span v-if="props.stashCount > 0" class="git-stash-count">{{ props.stashCount }}</span>
    </button>
    <span class="git-pop-actions-spacer" />
    <button
      v-if="props.commitAvailable"
      class="git-pop-action primary"
      data-git-action="commit"
      type="button"
      :disabled="props.commitDisabled"
      v-tooltip="props.commitTitle"
      @click="emit('commit')"
    >
      Закоммитить…
    </button>
    <button
      class="git-pop-action git-push-action"
      data-git-action="push"
      type="button"
      :disabled="props.push.disabled"
      v-tooltip="props.push.title"
      :aria-label="props.push.label"
      @click="emit('push')"
    >
      <Icon class="row-icon" name="arrowUp" :size="12" />
      <span>{{ props.push.label }}</span>
      <span v-if="props.push.count !== null" class="git-push-count">{{ props.push.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.git-pop-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.git-pop-actions-spacer {
  flex: 1;
}

.git-icon-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-icon-action:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-icon-action:disabled {
  opacity: 0.55;
}

.git-icon-action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-icon-action .spinning {
  animation: git-panel-spin 0.8s linear infinite;
}

.git-stash-toggle {
  position: relative;
  gap: 2px;
  width: auto;
  min-width: 28px;
  padding: 0 6px;
}

.git-stash-toggle.active {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.git-stash-count {
  color: var(--text-faint);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.git-stash-toggle.active .git-stash-count {
  color: var(--accent);
}

.git-pop-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  gap: 4px;
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    color 0.12s ease,
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.git-pop-action:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-pop-action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-pop-action.primary {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.git-pop-action:disabled {
  opacity: 0.55;
}

.git-push-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  margin-left: 1px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

@keyframes git-panel-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .git-pop-actions {
    gap: 8px;
  }

  .git-pop-actions-spacer {
    display: none;
  }

  .git-icon-action {
    width: 42px;
    height: 42px;
    border-radius: 8px;
  }

  .git-stash-toggle {
    width: auto;
    min-width: 42px;
    gap: 3px;
  }

  .git-pop-action {
    flex: 1 1 auto;
    min-height: 42px;
    padding: 8px 10px;
    font-size: 13px;
    border-radius: 8px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-icon-action,
  .git-pop-action {
    transition: none;
  }

  .git-icon-action .spinning {
    animation: none;
  }
}
</style>
