import { watchEffect } from "vue";

import { activeTab } from "../modules/session-manager";
import { settingsTabActive } from "../modules/settings-tab";

const BASE_TITLE = "Onto";

/** Заголовок вкладки браузера и окна PWA: видно открытую сессию и идет ли ход. */
export function useDocumentTitle(): void {
  watchEffect(() => {
    if (settingsTabActive.value) {
      document.title = `Настройки · ${BASE_TITLE}`;
      return;
    }
    const tab = activeTab.value;
    if (!tab) {
      document.title = BASE_TITLE;
      return;
    }
    const marker = tab.busy && tab.running ? "● " : "";
    document.title = `${marker}${tab.title} · ${BASE_TITLE}`;
  });
}
