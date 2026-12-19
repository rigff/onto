import { ref } from "vue";

const SCALE_STORAGE_KEY = "onto.ui-scale";
const MIN_SCALE = 0.6;
const MAX_SCALE = 1.8;
const SCALE_STEP = 0.1;

/** Масштаб интерфейса как в Windows Terminal: Ctrl+= / Ctrl+- / Ctrl+0. */
export function useUiScale() {
  const scale = ref(loadStoredScale());
  const indicatorVisible = ref(false);
  let hideTimer: number | undefined;

  function apply(): void {
    // CSS zoom (Chromium/WebView2): масштабирует и верстку, и шрифты разом.
    document.documentElement.style.setProperty("zoom", String(scale.value));
  }

  function setScale(next: number): void {
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 10) / 10));
    if (clamped === scale.value) return;
    scale.value = clamped;
    localStorage.setItem(SCALE_STORAGE_KEY, String(clamped));
    apply();
    flashIndicator();
  }

  function flashIndicator(): void {
    indicatorVisible.value = true;
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      indicatorVisible.value = false;
    }, 1200);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "=" || event.key === "+") {
      event.preventDefault();
      setScale(scale.value + SCALE_STEP);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      setScale(scale.value - SCALE_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      setScale(1);
    }
  }

  function init(): void {
    apply();
    window.addEventListener("keydown", onKeydown);
  }

  return { scale, indicatorVisible, init };
}

function loadStoredScale(): number {
  const stored = Number(localStorage.getItem(SCALE_STORAGE_KEY));
  return Number.isFinite(stored) && stored >= MIN_SCALE && stored <= MAX_SCALE ? stored : 1;
}
