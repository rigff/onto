import { ref } from "vue";

const THEME_STORAGE_KEY = "onto.theme";

export type ThemeName = "light" | "dark";

const theme = ref<ThemeName>(loadTheme());

function loadTheme(): ThemeName {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "dark" ? "dark" : "light";
}

function applyTheme(): void {
  document.documentElement.dataset.theme = theme.value;
}

// Тема применяется при первой загрузке модуля (TabsBar импортирован всегда).
applyTheme();

/** Светлая и темная темы интерфейса: выбор и запоминание. */
export function useTheme() {
  function setTheme(next: ThemeName): void {
    if (theme.value === next) return;
    theme.value = next;
    localStorage.setItem(THEME_STORAGE_KEY, next);
    applyTheme();
  }

  return { theme, setTheme };
}
