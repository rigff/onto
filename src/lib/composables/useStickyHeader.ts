// Липкие шапки раскрываемых карточек: шапка остается у верха ленты, пока
// виден раскрытый блок, поэтому длинный блок можно свернуть из любого места.

import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  type ComponentPublicInstance,
  type ComputedRef,
  type InjectionKey,
} from "vue";

import { uiZoom } from "../modules/ui-zoom";

/** Контекст вложенности липких шапок: отступ от верха ленты (сумма высот
 *  шапок раскрытых предков) и слой (у внешних выше, чтобы проезжающие
 *  вложенные шапки уходили под прилипшую внешнюю, а не поверх нее). */
interface StickyContext {
  offset: ComputedRef<number>;
  layer: ComputedRef<number>;
}

const stickyContextKey: InjectionKey<StickyContext> = Symbol("onto.sticky-context");

/** Слой корневой шапки: с запасом под вложенность любой глубины. */
const ROOT_LAYER = 6;
/** Сколько держим шапку в кадре после сворачивания: длительность fold-анимации. */
const COLLAPSE_REVEAL_MS = 320;

export interface StickyHeader {
  /** Биндинг ref для кнопки-шапки: :ref="bindHeader". */
  bindHeader: (element: Element | ComponentPublicInstance | null) => void;
  /** Инлайн-стиль шапки: отступ прилипания и слой на своем уровне вложенности. */
  headerStyle: ComputedRef<{ top: string; zIndex: string }>;
  /** После сворачивания возвращает шапку в зону видимости: если блок был
   *  прокручен, свернутая карточка не уезжает из виду. */
  revealHeaderAfterCollapse: () => Promise<void>;
}

/** Липкая шапка раскрываемой карточки: липнет к верху ленты и передает
 *  вложенным карточкам высоту своей шапки как их отступ прилипания. */
export function useStickyHeader(): StickyHeader {
  const headerRef = ref<HTMLElement | null>(null);
  const headerHeight = ref(0);
  const inherited = inject(stickyContextKey, undefined);
  const stickyTop = computed(() => inherited?.offset.value ?? 0);
  const layer = computed(() => (inherited ? inherited.layer.value - 1 : ROOT_LAYER));
  provide(stickyContextKey, {
    offset: computed(() => stickyTop.value + headerHeight.value),
    layer,
  });

  let headerObserver: ResizeObserver | undefined;

  function measureHeader(): void {
    // Дробная высота: иначе вложенная шапка на полпикселя наезжает на внешнюю.
    headerHeight.value = (headerRef.value?.getBoundingClientRect().height ?? 0) / uiZoom();
  }

  onMounted(() => {
    measureHeader();
    if (typeof ResizeObserver === "undefined" || !headerRef.value) return;
    headerObserver = new ResizeObserver(measureHeader);
    // border-box: у раскрытой шапки появляется линия снизу, высота меняется.
    headerObserver.observe(headerRef.value, { box: "border-box" });
  });

  onBeforeUnmount(() => headerObserver?.disconnect());

  // Липкость отсчитывается от верха контента ленты, а верхняя padding-полоса
  // ленты (--sticky-pad) должна оставаться над шапкой, иначе в ней мелькает
  // проезжающий контент.
  const headerStyle = computed(() => ({
    top: `calc(${stickyTop.value}px - var(--sticky-pad, 0px))`,
    zIndex: String(layer.value),
  }));

  function bindHeader(element: Element | ComponentPublicInstance | null): void {
    headerRef.value = element instanceof HTMLElement ? element : null;
  }

  async function revealHeaderAfterCollapse(): Promise<void> {
    await nextTick();
    const header = headerRef.value;
    if (!header) return;
    const scroller = scrollableAncestor(header);
    if (!scroller) return;
    // Куда шапка должна попасть: верх ленты плюс отступ липких предков.
    const keepInView = (): void => {
      const offscreen =
        (header.getBoundingClientRect().top -
          (scroller.getBoundingClientRect().top + stickyTop.value * uiZoom())) /
        uiZoom();
      if (offscreen < 0) scroller.scrollTop += offscreen;
    };
    keepInView();
    // Тело карточки сворачивается анимацией: пока оно оседает, шапка уезжает
    // вверх, поэтому подтягиваем ленту каждый кадр, а не один раз.
    await new Promise<void>((resolve) => {
      const deadline = performance.now() + COLLAPSE_REVEAL_MS;
      const step = (): void => {
        keepInView();
        if (performance.now() < deadline) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  return { bindHeader, headerStyle, revealHeaderAfterCollapse };
}

/** Ближайший прокручиваемый предок: лента сообщений. */
function scrollableAncestor(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflowY = getComputedStyle(parent).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}
