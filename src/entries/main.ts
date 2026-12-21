import { createApp } from "vue";

import App from "../App.vue";
import WebLogin from "../components/WebLogin.vue";
import "../styles.css";
import { ensureWebAccess } from "../lib/modules/web-auth";

void bootstrap();

/** В браузере сначала проверяем вход: без cookie-сессии показываем форму
 *  кода доступа, в окне Tauri и после входа запускаем приложение. */
async function bootstrap(): Promise<void> {
  if (await ensureWebAccess()) {
    createApp(App).mount("#app");
    return;
  }
  createApp(WebLogin).mount("#app");
}
