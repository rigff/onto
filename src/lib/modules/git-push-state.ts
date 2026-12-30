// Состояние кнопки пуша в панели git: она активна только когда реально есть
// что отправить - опубликовать ветку или отправить коммиты впереди upstream.
// Разошедшаяся ветка (впереди и позади) отправляется только через force push.

import { plural } from "./activity-summary";
import type { GitWorkspaceStatus } from "./session-git";

export interface GitPushState {
  disabled: boolean;
  /** Короткая подпись на кнопке: «Пуш» или «Опубликовать». */
  label: string;
  /** Сколько коммитов уйдет в upstream (счетчик на кнопке). */
  count: number | null;
  title: string;
  /** Ветка разошлась с upstream: обычный push отклонится, нужен force push. */
  diverged: boolean;
}

export interface GitPushInput {
  status: GitWorkspaceStatus | null;
  remotes: readonly string[];
  remotesLoaded: boolean;
  busy: boolean;
}

function preferredRemote(remotes: readonly string[]): string {
  return remotes.includes("origin") ? "origin" : (remotes[0] ?? "origin");
}

function commitsLabel(count: number): string {
  return `${count} ${plural(count, "коммит", "коммита", "коммитов")}`;
}

const BLOCKED_HEAD: GitPushState = {
  disabled: true,
  label: "Пуш",
  count: null,
  title: "Открепленный HEAD: переключитесь на ветку",
  diverged: false,
};

export function describeGitPush(input: GitPushInput): GitPushState {
  const { status, remotes, remotesLoaded, busy } = input;
  if (!status || !status.isRepo) {
    return { disabled: true, label: "Пуш", count: null, title: "", diverged: false };
  }
  if (status.branch === "HEAD") return BLOCKED_HEAD;
  const noRemote = remotesLoaded && remotes.length === 0;
  const busyTitle = "Дождитесь конца хода, чтобы отправить ветку";
  if (!status.upstream) {
    return {
      disabled: busy || noRemote,
      label: "Опубликовать",
      count: null,
      title: busy
        ? busyTitle
        : noRemote
          ? "Нет удаленного репозитория для отправки"
          : `Опубликовать ветку в ${preferredRemote(remotes)} и создать upstream`,
      diverged: false,
    };
  }
  const { upstream, ahead, behind } = status;
  const diverged = ahead > 0 && behind > 0;
  if (busy) {
    return { disabled: true, label: "Пуш", count: ahead || null, title: busyTitle, diverged };
  }
  if (noRemote) {
    return {
      disabled: true,
      label: "Пуш",
      count: ahead || null,
      title: "Нет удаленного репозитория для отправки",
      diverged,
    };
  }
  if (ahead === 0) {
    return {
      disabled: true,
      label: "Пуш",
      count: null,
      title:
        behind > 0
          ? `Сначала заберите изменения из ${upstream}: позади ${behind}`
          : "Нет новых коммитов для отправки",
      diverged: false,
    };
  }
  return {
    disabled: false,
    label: "Пуш",
    count: ahead,
    title: diverged
      ? `Ветка разошлась с ${upstream}: впереди ${ahead}, позади ${behind}. Открыть отправку с force push`
      : `Отправить (push) ${commitsLabel(ahead)} в ${upstream}`,
    diverged,
  };
}
