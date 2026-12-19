import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  clearScreen: false,
  server: {
    // Именно IPv4: на Windows localhost может разрешиться в ::1, и тогда
    // окно WebView2 со своим порядком адресов не находит dev-сервер.
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    // Cross-origin isolation: без нее нет SharedArrayBuffer, а без него
    // многопоточная сборка tinyasr не запустится (то же в tauri.conf.json).
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
    // Rust и первая версия приложения пересборки не требуют.
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome120",
    rollupOptions: {
      input: {
        main: "index.html",
      },
    },
  },
});
