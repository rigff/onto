<script setup lang="ts">
import { computed } from "vue";

import {
  buildBranchColors,
  buildCommitGraph,
  colorForName,
  localBranchOfRemote,
  type CommitGraphRow,
} from "../../lib/modules/git-graph";
import type { GitCommit, GitRef } from "../../lib/modules/git-history";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Журнал коммитов: строки с графом веток в левом желобе (как в IntelliJ).
 *  Цвет линии - цвет ветки, на ее вершине цвет меняется. Клик по строке
 *  открывает diff коммита, кнопка с иконкой копирует хеш. */
const props = defineProps<{
  commits: GitCommit[];
  copiedHash: string | null;
}>();
const emit = defineEmits<{ open: [commit: GitCommit]; copy: [commit: GitCommit] }>();

const EMPTY_GRAPH_ROW: CommitGraphRow = {
  nodeLane: 0,
  through: [],
  incomingLane: null,
  continues: false,
  forks: [],
  laneCount: 1,
  color: 0,
};

const historyRows = computed(() => {
  const graph = buildCommitGraph(props.commits);
  return props.commits.map((commit, index) => ({
    commit,
    graph: graph[index] ?? EMPTY_GRAPH_ROW,
  }));
});

const branchColors = computed(() => buildBranchColors(props.commits));

const graphLanes = computed(() =>
  Math.max(1, ...historyRows.value.map((row) => row.graph.laneCount)),
);
const graphWidth = computed(() => 14 + graphLanes.value * 12 + 4);
const timelineStyle = computed(() => ({ "--graph-width": `${graphWidth.value}px` }));

function laneCenter(lane: number): number {
  return 14 + lane * 12 + 4;
}

function laneClass(color: number): string {
  return `lane-color-${color % 6}`;
}

/** Цвет метки ветки на коммите: у локальной - ее слот, у удаленной - цвет
 *  одноименной локальной ветки, у тега своего цвета нет. */
function refColor(ref: GitRef): string | null {
  if (ref.kind === "tag") return null;
  const name = ref.kind === "remote" ? localBranchOfRemote(ref.name) : ref.name;
  return laneClass(branchColors.value.get(name) ?? colorForName(ref.name));
}

function forkPath(fork: { from: number; to: number }): string {
  const from = laneCenter(fork.from);
  const to = laneCenter(fork.to);
  return `M ${from} 50 C ${from} 78, ${to} 74, ${to} 100`;
}

function formatCommitShortDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function rowTooltip(commit: GitCommit): string {
  return `${commit.shortHash} · ${commit.subject} · клик - показать изменения`;
}

function copyTooltip(commit: GitCommit): string {
  return props.copiedHash === commit.hash ? "Хеш скопирован" : "Копировать полный хеш";
}
</script>

<template>
  <div class="git-timeline" :style="timelineStyle">
    <ul class="git-timeline-list" aria-label="История коммитов">
      <li
        v-for="{ commit, graph } in historyRows"
        :key="commit.hash"
        class="git-commit-row"
        :class="`type-${commit.typeKind}`"
      >
        <span class="git-commit-graph" aria-hidden="true">
          <span
            v-for="line in graph.through"
            :key="`t${line.lane}`"
            class="git-graph-line"
            :class="laneClass(line.color)"
            :style="{ left: `${laneCenter(line.lane)}px` }"
          />
          <span
            v-if="graph.incomingLane !== null"
            class="git-graph-line git-graph-in"
            :class="laneClass(graph.color)"
            :style="{ left: `${laneCenter(graph.incomingLane)}px` }"
          />
          <span
            v-if="graph.continues"
            class="git-graph-line git-graph-out"
            :class="laneClass(graph.color)"
            :style="{ left: `${laneCenter(graph.nodeLane)}px` }"
          />
          <svg
            v-if="graph.forks.length > 0"
            class="git-graph-forks"
            :viewBox="`0 0 ${graphWidth} 100`"
            preserveAspectRatio="none"
          >
            <path
              v-for="(fork, forkIndex) in graph.forks"
              :key="forkIndex"
              :d="forkPath(fork)"
              :class="laneClass(fork.color)"
            />
          </svg>
          <span
            class="git-graph-node"
            :class="laneClass(graph.color)"
            :style="{ left: `${laneCenter(graph.nodeLane)}px` }"
          />
        </span>
        <button
          class="git-commit-open"
          type="button"
          v-tooltip="rowTooltip(commit)"
          :aria-label="`Открыть diff коммита ${commit.shortHash}: ${commit.subject}`"
          @click="emit('open', commit)"
        />
        <span class="git-commit-hash">{{ commit.shortHash }}</span>
        <button
          class="git-commit-copy"
          type="button"
          v-tooltip="copyTooltip(commit)"
          :aria-label="`Копировать полный хеш ${commit.hash}`"
          @click="emit('copy', commit)"
        >
          <Icon :name="props.copiedHash === commit.hash ? 'check' : 'copy'" :size="12" />
        </button>
        <span class="git-commit-type" :class="`git-commit-type-${commit.typeKind}`">
          {{ commit.type }}
        </span>
        <span class="git-commit-subject">
          <span
            v-for="(refItem, refIndex) in commit.refs"
            :key="`${refItem.kind}:${refItem.name}`"
            class="git-commit-ref"
            :class="[
              {
                head: commit.head && refIndex === 0 && refItem.kind === 'branch',
                remote: refItem.kind === 'remote',
                tag: refItem.kind === 'tag',
              },
              refColor(refItem),
            ]"
          >
            {{ refItem.name }}
          </span>
          <span class="git-commit-subject-text">{{ commit.subject }}</span>
        </span>
        <span class="git-commit-author" v-tooltip="commit.author">
          <span class="git-commit-avatar" aria-hidden="true">
            {{ commit.initials }}
          </span>
          <span class="git-commit-author-name">{{ commit.author }}</span>
        </span>
        <time class="git-commit-day" :datetime="commit.isoDate" v-tooltip="commit.isoDate">
          {{ formatCommitShortDay(commit.date) }}
        </time>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.git-timeline {
  --graph-width: 42px;
  position: relative;
}

.git-timeline-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.git-commit-row {
  position: relative;
  display: grid;
  grid-template-columns: 48px 20px 54px minmax(0, 1fr) auto auto;
  grid-template-areas: "hash copy type subject author day";
  align-items: center;
  column-gap: 7px;
  min-height: 34px;
  padding: 7px 14px 7px calc(var(--graph-width) + 8px);
  border-top: 1px solid var(--border);
  transition: background-color 0.12s ease;
}

.git-commit-row:last-child {
  border-bottom: 1px solid var(--border);
}

.git-commit-row:hover {
  background: var(--hover);
}

.git-commit-graph {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: var(--graph-width);
  pointer-events: none;
}

.git-graph-line {
  position: absolute;
  top: -1px;
  bottom: -1px;
  width: 2px;
  margin-left: -1px;
  border-radius: 1px;
  background: var(--lane-color);
  opacity: 0.55;
}

.git-graph-in {
  bottom: 50%;
}

.git-graph-out {
  top: 50%;
}

.git-graph-forks {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.git-graph-forks path {
  fill: none;
  stroke: var(--lane-color);
  stroke-width: 2;
  opacity: 0.55;
  vector-effect: non-scaling-stroke;
}

.git-graph-node {
  position: absolute;
  top: 50%;
  z-index: 2;
  width: 9px;
  height: 9px;
  margin: -4.5px 0 0 -4.5px;
  border-radius: 50%;
  background: var(--lane-color);
  box-shadow: 0 0 0 2px var(--glass-panel);
}

.lane-color-0 {
  --lane-color: var(--accent);
}

.lane-color-1 {
  --lane-color: var(--green);
}

.lane-color-2 {
  --lane-color: var(--warning);
}

.lane-color-3 {
  --lane-color: var(--orange);
}

.lane-color-4 {
  --lane-color: var(--blue);
}

.lane-color-5 {
  --lane-color: var(--danger);
}

.git-commit-open {
  position: absolute;
  inset: 0;
  z-index: 1;
  border: none;
  background: transparent;
  cursor: pointer;
}

.git-commit-open:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.git-commit-row > span,
.git-commit-row > time {
  pointer-events: none;
}

.git-commit-hash {
  grid-area: hash;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: 11px;
}

.git-commit-copy {
  grid-area: copy;
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-faint);
  transition:
    color 0.12s ease,
    background-color 0.12s ease;
}

.git-commit-copy:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.git-commit-copy:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.git-commit-type {
  grid-area: type;
  justify-self: start;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 10px;
  line-height: 15px;
  white-space: nowrap;
}

.git-commit-type-feat {
  border-color: transparent;
  background: var(--green-soft);
  color: var(--green);
}

.git-commit-type-fix {
  border-color: transparent;
  background: var(--danger-soft);
  color: var(--danger);
}

.git-commit-type-perf {
  border-color: transparent;
  background: var(--warning-soft);
  color: var(--warning);
}

.git-commit-subject {
  grid-area: subject;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
}

.git-commit-ref {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 9.5px;
  line-height: 15px;
  white-space: nowrap;
}

/* Метка ветки окрашена в цвет ее линии в графе: видно, где кончается main
   и начинается feature. */
.git-commit-ref:not(.tag) {
  color: var(--lane-color, var(--text-dim));
}

.git-commit-ref.head {
  background: var(--accent-soft);
  color: var(--accent);
}

.git-commit-ref.remote {
  background: transparent;
  border: 1px dashed color-mix(in srgb, var(--lane-color, var(--border-strong)) 55%, transparent);
}

.git-commit-ref.tag {
  background: var(--warning-soft);
  color: var(--warning);
}

.git-commit-subject-text {
  min-width: 0;
  overflow: hidden;
  color: var(--text-dim);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-commit-row:hover .git-commit-subject-text {
  color: var(--text);
}

.git-commit-author {
  grid-area: author;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 104px;
}

.git-commit-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
}

.git-commit-author-name {
  overflow: hidden;
  color: var(--text-faint);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-commit-day {
  grid-area: day;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .git-commit-row {
    grid-template-columns: auto auto auto minmax(0, 1fr);
    grid-template-areas:
      "hash copy type day"
      "subject subject subject subject"
      "author author author author";
    row-gap: 4px;
    min-height: 42px;
    padding: 10px 14px 10px calc(var(--graph-width) + 6px);
  }

  .git-graph-node {
    width: 10px;
    height: 10px;
    margin: -5px 0 0 -5px;
  }

  .git-commit-hash {
    font-size: 12px;
  }

  .git-commit-copy {
    width: 42px;
    height: 42px;
    margin: -14px -8px;
  }

  .git-commit-type {
    padding: 2px 7px;
    font-size: 11px;
  }

  .git-commit-subject {
    flex-wrap: wrap;
    gap: 4px;
    overflow: visible;
  }

  .git-commit-ref {
    font-size: 10.5px;
    line-height: 17px;
  }

  .git-commit-subject-text {
    display: -webkit-box;
    flex: 1 1 100%;
    font-size: 13px;
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }

  .git-commit-avatar {
    width: 20px;
    height: 20px;
    font-size: 10px;
  }

  .git-commit-author-name {
    font-size: 12px;
  }

  .git-commit-day {
    justify-self: end;
    font-size: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-commit-row,
  .git-commit-copy {
    transition: none;
  }
}
</style>
