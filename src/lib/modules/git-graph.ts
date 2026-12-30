// Раскладка графа веток для журнала коммитов (стиль IntelliJ): колонки-лейны,
// продолжение линии по первому родителю и слияния/развилки в другие колонки.
// Цвет линии - цвет ветки: на вершине ветки (метке ветки) он меняется, поэтому
// видно, где кончается main и начинается feature.

import type { GitCommit } from "./git-history";

/** Сколько цветов в палитре линий графа (lane-color-0..5 в стилях). */
export const LANE_COLOR_COUNT = 6;

export interface CommitGraphRow {
  /** Колонка узла коммита. */
  nodeLane: number;
  /** Сквозные линии через строку: колонка и цвет ветки. */
  through: Array<{ lane: number; color: number }>;
  /** Колонка входящей линии сверху (null у вершины ветки). */
  incomingLane: number | null;
  /** Первый родитель продолжает колонку узла вниз. */
  continues: boolean;
  /** Кривые от узла к другим колонкам (слияние или присоединение ветки). */
  forks: Array<{ from: number; to: number; color: number }>;
  /** Сколько колонок занимает строка. */
  laneCount: number;
  /** Цвет узла и его линий (слот палитры ветки). */
  color: number;
}

/** Стабильный слот палитры по имени (для веток без назначенного цвета). */
export function colorForName(name: string): number {
  let sum = 0;
  for (let index = 0; index < name.length; index += 1) sum = (sum * 31 + name.charCodeAt(index)) >>> 0;
  return sum % LANE_COLOR_COUNT;
}

/** Имя локальной ветки для удаленной метки: origin/main -> main. */
export function localBranchOfRemote(remoteRef: string): string {
  const slash = remoteRef.indexOf("/");
  return slash > 0 ? remoteRef.slice(slash + 1) : remoteRef;
}

/**
 * Цвета локальных веток: текущая (HEAD) получает слот 0 (акцент), остальные
 * по порядку появления от новых вершин к старым. Цвет метки стабилен, пока
 * не изменится набор веток.
 */
export function buildBranchColors(commits: readonly GitCommit[]): Map<string, number> {
  const colors = new Map<string, number>();
  let next = 0;
  const assign = (name: string): void => {
    if (colors.has(name)) return;
    colors.set(name, next % LANE_COLOR_COUNT);
    next += 1;
  };
  for (const commit of commits) {
    if (!commit.head) continue;
    for (const ref of commit.refs) {
      if (ref.kind === "branch") assign(ref.name);
    }
    break;
  }
  for (const commit of commits) {
    for (const ref of commit.refs) {
      if (ref.kind === "branch") assign(ref.name);
    }
  }
  return colors;
}

/** Строит раскладку по коммитам в порядке от новых к старым. */
export function buildCommitGraph(commits: readonly GitCommit[]): CommitGraphRow[] {
  const known = new Set(commits.map((commit) => commit.hash));
  const branchColors = buildBranchColors(commits);
  const tipColor = (commit: GitCommit): number | null => {
    for (const ref of commit.refs) {
      if (ref.kind === "branch") {
        return branchColors.get(ref.name) ?? colorForName(ref.name);
      }
    }
    for (const ref of commit.refs) {
      if (ref.kind !== "remote") continue;
      const local = localBranchOfRemote(ref.name);
      return branchColors.get(local) ?? colorForName(ref.name);
    }
    return null;
  };
  const lanes: Array<{ hash: string; color: number } | null> = [];
  const rows: CommitGraphRow[] = [];
  for (const commit of commits) {
    const parents = commit.parents.filter((parent) => known.has(parent));
    let lane = lanes.findIndex((pending) => pending?.hash === commit.hash);
    const incomingLane = lane >= 0 ? lane : null;
    const inherited = incomingLane !== null ? (lanes[incomingLane]?.color ?? null) : null;
    if (lane < 0) {
      lane = lanes.length;
    }
    // Цвет коммита: метка ветки на нем меняет цвет линии, иначе наследуется
    // от ветки потомка (входящей линии), и только у безметочной вершины - свой.
    const color =
      tipColor(commit) ?? inherited ?? (lane % LANE_COLOR_COUNT);
    const through = lanes
      .map((pending, index) =>
        pending !== null && index !== lane ? { lane: index, color: pending.color } : null,
      )
      .filter((line): line is { lane: number; color: number } => line !== null);
    lanes[lane] = { hash: commit.hash, color };
    const forks: Array<{ from: number; to: number; color: number }> = [];
    let continues = false;
    const [first, ...rest] = parents;
    if (first) {
      const existing = lanes.findIndex(
        (pending, index) => pending?.hash === first && index !== lane,
      );
      if (existing >= 0) {
        lanes[lane] = null;
        forks.push({ from: lane, to: existing, color });
      } else {
        lanes[lane] = { hash: first, color };
        continues = true;
      }
    } else {
      lanes[lane] = null;
    }
    for (const parent of rest) {
      let target = lanes.findIndex(
        (pending, index) => pending?.hash === parent && index !== lane,
      );
      if (target >= 0) {
        forks.push({ from: lane, to: target, color });
        continue;
      }
      const free = lanes.findIndex((pending, index) => pending === null && index !== lane);
      if (free >= 0) {
        lanes[free] = { hash: parent, color };
        target = free;
      } else {
        lanes.push({ hash: parent, color });
        target = lanes.length - 1;
      }
      forks.push({ from: lane, to: target, color });
    }
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
    const maxIndex = Math.max(
      lane,
      lanes.length - 1,
      ...through.map((line) => line.lane),
      ...forks.map((fork) => fork.to),
    );
    rows.push({
      nodeLane: lane,
      through,
      incomingLane,
      continues,
      forks,
      laneCount: maxIndex + 1,
      color,
    });
  }
  return rows;
}
