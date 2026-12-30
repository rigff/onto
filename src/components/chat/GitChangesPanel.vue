<script setup lang="ts">
import type { GitChangeGroup } from "../../lib/modules/git-change-groups";
import {
  gitChangeKindShortLabel,
  type GitChangeBreakdownPart,
  type GitChangedFile,
  type GitWorkspaceStatus,
} from "../../lib/modules/session-git";
import { vTooltip } from "../../lib/modules/tooltip-directive";

/** Вкладка «Изменения»: разбивка по видам и файлы рабочего дерева,
 *  сгруппированные на файлы сессии и остальное. Клик по файлу открывает diff. */
const props = defineProps<{
  status: GitWorkspaceStatus;
  stateLabel: string;
  groups: GitChangeGroup[];
  breakdownParts: GitChangeBreakdownPart[];
  lastOpenedPath: string | null;
}>();
const emit = defineEmits<{ open: [change: GitChangedFile] }>();

function fileTooltip(change: GitChangedFile): string {
  return `${change.path} · ${gitChangeKindShortLabel(change.kind)} · клик - показать diff`;
}

function fileLabel(change: GitChangedFile): string {
  return `${change.path}: ${gitChangeKindShortLabel(change.kind)}. Показать diff`;
}
</script>

<template>
  <p class="git-pop-state" :aria-label="props.stateLabel">
    <template v-if="props.status.dirtyCount === 0">Рабочее дерево чистое</template>
    <span v-else class="git-pop-breakdown">
      <span
        v-for="part in props.breakdownParts"
        :key="part.kind"
        class="git-kind-stat"
        :class="`change-kind-${part.kind}`"
      >
        <span class="git-kind-dot" aria-hidden="true" />
        {{ part.label }} {{ part.count }}
      </span>
    </span>
  </p>
  <div v-if="props.groups.length > 0" class="git-pop-scroll">
    <section
      v-for="group in props.groups"
      :key="group.key"
      class="git-pop-group"
      :aria-label="group.title"
    >
      <h3 class="git-pop-group-title">{{ group.title }}</h3>
      <ul class="git-pop-files" :aria-label="group.title">
        <li v-for="change in group.changes" :key="change.path">
          <button
            class="git-pop-file"
            :class="{ active: props.lastOpenedPath === change.path }"
            type="button"
            :data-path="change.path"
            v-tooltip="fileTooltip(change)"
            :aria-label="fileLabel(change)"
            @click="emit('open', change)"
          >
            <span class="git-pop-file-path">{{ change.path }}</span>
            <span
              class="git-pop-file-dot"
              :class="`change-kind-${change.kind}`"
              aria-hidden="true"
            />
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.git-pop-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.git-pop-breakdown {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

.git-kind-stat {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
}

.git-kind-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.git-pop-scroll {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 190px;
  margin: 0 -4px;
  padding: 0 4px;
  overflow-x: hidden;
  overflow-y: auto;
}

.git-pop-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.git-pop-group + .git-pop-group {
  padding-top: 9px;
  border-top: 1px solid var(--border);
}

.git-pop-group-title {
  margin: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
}

.git-pop-files {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.git-pop-file {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: calc(100% + 12px);
  min-width: 0;
  margin: 0 -6px;
  padding: 3px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.git-pop-file:hover,
.git-pop-file.active {
  background: var(--hover);
}

.git-pop-file:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.git-pop-file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.5;
}

.git-pop-file:hover .git-pop-file-path {
  color: var(--text);
}

/* Индикатор вида изменения: одна цветная точка вместо подписи в строке. */
.git-pop-file-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

@media (max-width: 720px) {
  .git-pop-scroll {
    max-height: 280px;
  }

  .git-pop-file {
    min-height: 42px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 9px 8px;
    border-radius: 8px;
  }

  .git-pop-file-dot {
    width: 8px;
    height: 8px;
  }

  .git-pop-file-path,
  .git-pop-state,
  .git-kind-stat {
    font-size: 13px;
  }

  .git-pop-group-title {
    font-size: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-pop-file {
    transition: none;
  }
}
</style>
