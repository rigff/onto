import { computed, ref } from "vue";

const STORAGE_KEY = "onto.sidebar-hidden";
const COMPACT_QUERY = "(max-width: 980px)";

// Ручное скрытие панели помним между запусками; в узком окне панель
// скрывается сама и открывается поверх контента (drawer) по кнопке/Ctrl+B.
const manuallyHidden = ref(localStorage.getItem(STORAGE_KEY) === "on");
const media = window.matchMedia(COMPACT_QUERY);
const compactViewport = ref(media.matches);
const drawerOpen = ref(false);

media.addEventListener("change", (event) => {
  compactViewport.value = event.matches;
  if (!event.matches) drawerOpen.value = false;
});

const sidebarVisible = computed(() =>
  compactViewport.value ? drawerOpen.value : !manuallyHidden.value,
);
// Счетчик запросов фокуса на панель сессий (Ctrl+Shift+E, как Explorer в VS Code).
const focusRequest = ref(0);

/** Показ и скрытие панели сессий: кнопка в верхней панели и Ctrl+B. */
export function useSidebarVisibility() {
  function toggle(): void {
    if (compactViewport.value) {
      drawerOpen.value = !drawerOpen.value;
      return;
    }
    manuallyHidden.value = !manuallyHidden.value;
    localStorage.setItem(STORAGE_KEY, manuallyHidden.value ? "on" : "off");
  }

  function closeDrawer(): void {
    drawerOpen.value = false;
  }

  /** Открывает панель, если скрыта, и просит перевести на нее фокус. */
  function focusSessions(): void {
    if (compactViewport.value) {
      drawerOpen.value = true;
    } else if (manuallyHidden.value) {
      manuallyHidden.value = false;
      localStorage.setItem(STORAGE_KEY, "off");
    }
    focusRequest.value += 1;
  }

  return { sidebarVisible, compactViewport, toggle, closeDrawer, focusSessions };
}

export { sidebarVisible, compactViewport, focusRequest as sidebarFocusRequest };
