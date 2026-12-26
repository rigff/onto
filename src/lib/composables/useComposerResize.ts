// Ручка ресайза поля ввода: тянем вверх - поле растет вверх, низ остается
// на месте (композер прижат к низу окна); высота запоминается между запусками.

import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

const COMPOSER_HEIGHT_KEY = "onto.composer-height";
const MIN_COMPOSER_HEIGHT = 56;

export function useComposerResize(input: Ref<HTMLTextAreaElement | null>) {
  const resizingComposer = ref(false);
  // Высота и предел для aria-значений разделителя-ручки.
  const height = ref(MIN_COMPOSER_HEIGHT);
  const maxHeight = ref(0);
  let resizeStartY = 0;
  let resizeStartHeight = 0;
  let resizeClientY = 0;
  let resizeFrame = 0;
  let resizeMaxHeight = Number.POSITIVE_INFINITY;
  let observer: ResizeObserver | null = null;

  function measureHeight(element: HTMLTextAreaElement): void {
    height.value = Math.round(element.offsetHeight);
    const cssMax = Number.parseFloat(getComputedStyle(element).maxHeight);
    if (Number.isFinite(cssMax)) maxHeight.value = Math.round(cssMax);
  }

  /** Высота применяется раз в кадр: перетаскивание не должно перекладывать
   *  ленту сообщений на каждый pointermove. */
  function applyComposerResize(): void {
    resizeFrame = 0;
    const element = input.value;
    if (!element) return;
    const zoom = Number(document.documentElement.style.getPropertyValue("zoom")) || 1;
    const delta = (resizeStartY - resizeClientY) / zoom;
    const next = Math.min(resizeMaxHeight, Math.max(MIN_COMPOSER_HEIGHT, Math.round(resizeStartHeight + delta)));
    element.style.height = `${next}px`;
    height.value = Math.round(next);
  }

  function onPointerMove(event: PointerEvent): void {
    resizeClientY = event.clientY;
    if (resizeFrame !== 0) return;
    resizeFrame = requestAnimationFrame(applyComposerResize);
  }

  function stopResize(): void {
    if (!resizingComposer.value) return;
    resizingComposer.value = false;
    if (resizeFrame !== 0) {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = 0;
      applyComposerResize();
    }
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", stopResize);
    window.removeEventListener("pointercancel", stopResize);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    rememberHeight();
  }

  function startResize(event: PointerEvent): void {
    const element = input.value;
    if (!element) return;
    resizingComposer.value = true;
    resizeStartY = event.clientY;
    resizeStartHeight = element.offsetHeight;
    // Верхнюю границу задает CSS max-height (50vh): читаем ее один раз на старте.
    const cssMax = Number.parseFloat(getComputedStyle(element).maxHeight);
    resizeMaxHeight = Number.isFinite(cssMax) ? cssMax : Number.POSITIVE_INFINITY;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
    document.body.style.cursor = "ns-resize";
    document.body.style.userSelect = "none";
  }

  function restoreHeight(): void {
    const element = input.value;
    if (!element) return;
    const stored = Number(localStorage.getItem(COMPOSER_HEIGHT_KEY));
    if (Number.isFinite(stored) && stored >= MIN_COMPOSER_HEIGHT) {
      element.style.height = `${stored}px`;
    }
  }

  function rememberHeight(): void {
    const element = input.value;
    if (!element) return;
    try {
      localStorage.setItem(COMPOSER_HEIGHT_KEY, String(element.offsetHeight));
    } catch {
      // Переполнение хранилища не критично: высота проживет до перезапуска.
    }
  }

  /** Двойной клик по ручке возвращает поле к обычной высоте по умолчанию. */
  function resetHeight(): void {
    const element = input.value;
    if (!element) return;
    element.style.height = "";
    try {
      localStorage.removeItem(COMPOSER_HEIGHT_KEY);
    } catch {
      // Хранилище недоступно: высота уже сброшена в DOM.
    }
    measureHeight(element);
  }

  /** Стрелки на ручке меняют высоту шагом 16px, как у разделителя сайдбара. */
  function resizeBy(delta: number): void {
    const element = input.value;
    if (!element) return;
    const cssMax = Number.parseFloat(getComputedStyle(element).maxHeight);
    const limit = Number.isFinite(cssMax) ? cssMax : Number.POSITIVE_INFINITY;
    const next = Math.min(limit, Math.max(MIN_COMPOSER_HEIGHT, Math.round(element.offsetHeight + delta)));
    element.style.height = `${next}px`;
    height.value = next;
    rememberHeight();
  }

  onMounted(() => {
    restoreHeight();
    const element = input.value;
    if (!element) return;
    measureHeight(element);
    // Наблюдатель срабатывает и на каждом шаге перетаскивания: в это время
    // высоту сохранит stopResize, лишние записи в localStorage не нужны.
    observer = new ResizeObserver(() => {
      measureHeight(element);
      if (!resizingComposer.value) rememberHeight();
    });
    observer.observe(element);
  });

  onBeforeUnmount(() => {
    stopResize();
    observer?.disconnect();
    observer = null;
  });

  return { resizingComposer, startResize, resetHeight, resizeBy, height, maxHeight };
}
