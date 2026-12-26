import { ref } from "vue";

const WIDTH_STORAGE_KEY = "onto.sidebar-width";
export const SIDEBAR_DEFAULT_WIDTH = 260;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 560;

function clampWidth(value: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(value)));
}

/** Ширина левой панели с перетаскиванием за разделитель; живет в localStorage. */
export function useSidebarWidth() {
  const stored = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
  const width = ref(
    Number.isFinite(stored) && stored >= SIDEBAR_MIN_WIDTH && stored <= SIDEBAR_MAX_WIDTH
      ? stored
      : SIDEBAR_DEFAULT_WIDTH,
  );
  let dragging = false;
  let startClientX = 0;
  let startWidth = SIDEBAR_DEFAULT_WIDTH;
  let zoomFactor = 1;
  let pendingClientX = 0;
  let moveFrame = 0;

  /** Ширина применяется раз в кадр: смена layout на каждый pointermove
   *  перекладывала всю ленту чата. */
  function applyPendingWidth(): void {
    moveFrame = 0;
    // Тянем по приращению от точки захвата: абсолютная координата клика
    // ломалась от отступов, а при CSS-зуме != 100% координаты окна
    // расходятся с layout-пикселями и ползунок "убегал" в максимум.
    const delta = (pendingClientX - startClientX) / zoomFactor;
    width.value = clampWidth(startWidth + delta);
  }

  /** Новая ширина с ограничением; выбор сразу запоминается. */
  function setWidth(next: number): void {
    width.value = clampWidth(next);
    localStorage.setItem(WIDTH_STORAGE_KEY, String(width.value));
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging) return;
    pendingClientX = event.clientX;
    if (moveFrame !== 0) return;
    moveFrame = requestAnimationFrame(applyPendingWidth);
  }

  function stopDrag(): void {
    if (!dragging) return;
    dragging = false;
    if (moveFrame !== 0) {
      cancelAnimationFrame(moveFrame);
      moveFrame = 0;
      applyPendingWidth();
    }
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", stopDrag);
    window.removeEventListener("pointercancel", stopDrag);
    localStorage.setItem(WIDTH_STORAGE_KEY, String(width.value));
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }

  function startDrag(event: PointerEvent): void {
    dragging = true;
    startClientX = event.clientX;
    startWidth = width.value;
    zoomFactor = Number(document.documentElement.style.getPropertyValue("zoom")) || 1;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDrag);
    window.addEventListener("pointercancel", stopDrag);
    // Курсор и запрет выделения на время перетаскивания поверх всего окна.
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  /** Двойной клик по разделителю и Home возвращают стандартную ширину. */
  function resetWidth(): void {
    setWidth(SIDEBAR_DEFAULT_WIDTH);
  }

  /** Стрелки на разделителе меняют ширину шагом 16px. */
  function resizeBy(delta: number): void {
    setWidth(width.value + delta);
  }

  return { width, startDrag, resetWidth, resizeBy };
}
