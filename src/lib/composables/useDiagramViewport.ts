import { computed, nextTick, ref, useTemplateRef } from "vue";

const MIN_SCALE = 0.3;
const MAX_SCALE = 8;

/**
 * Панорама и зум диаграммы: перетаскивание мышью, колесо вокруг курсора,
 * кнопки масштаба. Один экземпляр на блок диаграммы (и в чате, и в окне).
 */
export function useDiagramViewport() {
  const viewportElement = useTemplateRef<HTMLDivElement>("viewportElement");
  const scale = ref(1);
  const offsetX = ref(0);
  const offsetY = ref(0);
  const dragging = ref(false);
  let lastX = 0;
  let lastY = 0;

  const transformStyle = computed(() => ({
    transform: `translate(${offsetX.value}px, ${offsetY.value}px) scale(${scale.value})`,
  }));

  function zoomBy(factor: number, centerX?: number, centerY?: number): void {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale.value * factor));
    if (centerX !== undefined && centerY !== undefined) {
      // Зум вокруг курсора: точка под курсором остается на месте.
      const ratio = next / scale.value;
      offsetX.value = centerX - (centerX - offsetX.value) * ratio;
      offsetY.value = centerY - (centerY - offsetY.value) * ratio;
    }
    scale.value = next;
  }

  /** Центрирует диаграмму или картинку в окне просмотра при масштабе 100%. */
  function centerContent(): void {
    const viewport = viewportElement.value;
    const content = viewport?.querySelector<HTMLElement>(".viewer-content");
    if (!viewport || !content) return;
    const svgElement = content.querySelector<SVGSVGElement>("svg");
    if (svgElement) {
      // У mermaid svg ширина 100%: фиксируем натуральный размер по viewBox,
      // чтобы масштаб 100% был реальным размером диаграммы.
      const box = svgElement.viewBox?.baseVal;
      if (box && box.width > 0) {
        svgElement.style.width = `${box.width}px`;
        svgElement.style.height = `${box.height}px`;
        svgElement.style.maxWidth = "none";
      }
    }
    const contentRect = content.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    offsetX.value = Math.max(0, (viewportRect.width - contentRect.width) / 2);
    offsetY.value = Math.max(0, (viewportRect.height - contentRect.height) / 2);
  }

  function resetView(): void {
    scale.value = 1;
    offsetX.value = 0;
    offsetY.value = 0;
    void nextTick(centerContent);
  }

  /** Клавиши масштаба просмотрщика: + / - / 0 без модификаторов. */
  function handleZoomKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.code === "Equal" || event.code === "NumpadAdd") {
      zoomBy(1.25);
      return true;
    }
    if (event.code === "Minus" || event.code === "NumpadSubtract") {
      zoomBy(1 / 1.25);
      return true;
    }
    if (event.code === "Digit0" || event.code === "Numpad0") {
      resetView();
      return true;
    }
    return false;
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    const viewport = viewportElement.value;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX - rect.left, event.clientY - rect.top);
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    // Тянем с подписи - выделяем текст (нативный жест); тянем с фона -
    // панорамируем. preventDefault только для панорамы, иначе он же
    // заблокирует выделение.
    const target = event.target;
    if (target instanceof Element && target.closest("text, tspan, foreignObject")) return;
    event.preventDefault();
    dragging.value = true;
    lastX = event.clientX;
    lastY = event.clientY;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging.value) return;
    offsetX.value += event.clientX - lastX;
    offsetY.value += event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
  }

  function onPointerUp(): void {
    dragging.value = false;
  }

  return {
    viewportElement,
    scale,
    dragging,
    transformStyle,
    zoomBy,
    resetView,
    centerContent,
    handleZoomKey,
    onWheel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
  };
}
