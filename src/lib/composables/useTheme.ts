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

/** Светлая и тёмная темы интерфейса: переключение и запоминание выбора. */
export function useTheme() {
  function toggle(): void {
    theme.value = theme.value === "light" ? "dark" : "light";
    localStorage.setItem(THEME_STORAGE_KEY, theme.value);
    applyTheme();
  }

  return { theme, toggle };
}
