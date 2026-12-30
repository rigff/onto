// Запрос на открытие поповера git из палитры команд: попадает в ту вкладку,
// чей SessionGitControl сейчас смонтирован, с нужным разделом.

import { ref } from "vue";

export type GitPanelView = "changes" | "history";

export interface GitPanelRequest {
  tabId: string;
  nonce: number;
  view: GitPanelView;
}

export const gitPanelRequest = ref<GitPanelRequest | null>(null);
let nextNonce = 0;

export function requestGitPanel(tabId: string, view: GitPanelView = "changes"): void {
  nextNonce += 1;
  gitPanelRequest.value = { tabId, nonce: nextNonce, view };
}
