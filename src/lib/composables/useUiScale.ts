import { ref } from "vue";

const SCALE_STORAGE_KEY = "onto.ui-scale";
const MIN_SCALE = 0.6;
const MAX_SCALE = 1.8;
const SCALE_STEP = 0.1;

// Состояние общее на все вызовы: окно, индикатор масштаба и палитра команд
// читают и меняют один и тот же масштаб.
const scale = ref(loadStoredScale());
const indicatorVisible = ref(false);
let hideTimer: number | undefined;
let keydownInstalled = false;
let resizeInstalled = false;

/** Размер окна в логических пикселях внутри zoom: единицы vw/vh при CSS zoom
 *  на корне считаются от немасштабированного вьюпорта и пересчитываются
 *  zoom-ом повторно, из-за чего окна и диалоги вылезают за экран. */
function applyViewportVars(): void {
  const root = document.documentElement;
  const zoom = scale.value > 0 ? scale.value : 1;
  root.style.setProperty("--viewport-w", `${window.innerWidth / zoom}px`);
  root.style.setProperty("--viewport-h", `${window.innerHeight / zoom}px`);
}

function apply(): void {
  // CSS zoom (Chromium/WebView2): масштабирует и верстку, и шрифты разом.
  document.documentElement.style.setProperty("zoom", String(scale.value));
  applyViewportVars();
}

function flashIndicator(): void {
  indicatorVisible.value = true;
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    indicatorVisible.value = false;
  }, 1200);
}

/** Меняет масштаб интерфейса и запоминает выбор; общий для окна и палитры. */
export function setUiScale(next: number): void {
  const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 10) / 10));
  if (clamped === scale.value) return;
  scale.value = clamped;
  localStorage.setItem(SCALE_STORAGE_KEY, String(clamped));
  apply();
  flashIndicator();
}

function onKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === "=" || event.key === "+") {
    event.preventDefault();
    setUiScale(scale.value + SCALE_STEP);
  } else if (event.key === "-" || event.key === "_") {
    event.preventDefault();
    setUiScale(scale.value - SCALE_STEP);
  } else if (event.key === "0") {
    event.preventDefault();
    setUiScale(1);
  }
}

/** Масштаб интерфейса как в Windows Terminal: Ctrl+= / Ctrl+- / Ctrl+0. */
export function useUiScale() {
  function init(): void {
    apply();
    if (!resizeInstalled) {
      resizeInstalled = true;
      window.addEventListener("resize", applyViewportVars);
    }
    if (keydownInstalled) return;
    keydownInstalled = true;
    window.addEventListener("keydown", onKeydown);
  }

  return { scale, indicatorVisible, init, setScale: setUiScale };
}

function loadStoredScale(): number {
  const stored = Number(localStorage.getItem(SCALE_STORAGE_KEY));
  return Number.isFinite(stored) && stored >= MIN_SCALE && stored <= MAX_SCALE ? stored : 1;
}
