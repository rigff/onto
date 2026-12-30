// Директива v-tooltip: содержимое подсказки живет в WeakMap, а одна общая
// подписка на документ обслуживает все триггеры. Обычные элементы находим по
// цели события, а disabled-кнопки браузер исключает из hit-testing, поэтому
// для них проверяем зарегистрированные триггеры по координатам курсора.

import type { Directive } from "vue";

import {
  hideTooltip,
  normalizeTooltip,
  showTooltip,
  tooltipState,
  type TooltipContent,
  type TooltipValue,
} from "./tooltip";

const HOVER_DELAY_MS = 500;
const REOPEN_WINDOW_MS = 400;
const TRIGGER_ATTR = "data-tooltip-trigger";
const DISABLED_MATCH = ":disabled, [aria-disabled='true']";

let installed = false;
let hovered: HTMLElement | null = null;
let showTimer: number | undefined;
let lastHiddenAt = 0;
let pressing = false;
/** Фокус пришел клавишей Tab: только тогда показываем подсказку по фокусу. */
let tabbing = false;
const triggers = new Set<HTMLElement>();
const contents = new WeakMap<HTMLElement, TooltipContent>();

function closestTrigger(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>(`[${TRIGGER_ATTR}]`);
}

function disabledTriggerAt(x: number, y: number): HTMLElement | null {
  for (const candidate of triggers) {
    if (!candidate.isConnected || !candidate.matches(DISABLED_MATCH)) continue;
    if (!contents.get(candidate)) continue;
    const rect = candidate.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return candidate;
  }
  return null;
}

function cancelPendingShow(): void {
  if (showTimer !== undefined) {
    window.clearTimeout(showTimer);
    showTimer = undefined;
  }
}

function hideActive(): void {
  cancelPendingShow();
  if (tooltipState.request) {
    lastHiddenAt = Date.now();
    hideTooltip();
  }
}

function onPointerMove(event: PointerEvent): void {
  if (event.pointerType === "touch") return;
  const trigger =
    disabledTriggerAt(event.clientX, event.clientY) ?? closestTrigger(event.target);
  if (trigger === hovered) return;
  hovered = trigger;
  cancelPendingShow();
  if (!trigger) {
    hideActive();
    return;
  }
  const content = contents.get(trigger);
  if (!content) {
    hideActive();
    return;
  }
  if (tooltipState.request) hideActive();
  // После только что закрытой подсказки следующая открывается без задержки:
  // перебор иконок подряд не должен каждый раз ждать полсекунды.
  const delay = Date.now() - lastHiddenAt < REOPEN_WINDOW_MS ? 0 : HOVER_DELAY_MS;
  if (delay === 0) {
    showTooltip(trigger, content);
    return;
  }
  showTimer = window.setTimeout(() => {
    showTimer = undefined;
    const latest = hovered === trigger && trigger.isConnected ? contents.get(trigger) : null;
    if (latest) showTooltip(trigger, latest);
  }, delay);
}

function onPointerDown(): void {
  pressing = true;
  tabbing = false;
  hovered = null;
  hideActive();
}

function onPointerUp(): void {
  pressing = false;
}

function onFocusIn(event: FocusEvent): void {
  const fromTab = tabbing;
  tabbing = false;
  const trigger = closestTrigger(event.target);
  // Подсказка по фокусу нужна клавиатурной навигации; фокус от клика и
  // программный фокус (например, после открытия поповера) ее не открывают.
  if (!trigger || pressing || !fromTab) return;
  const content = contents.get(trigger);
  if (content) showTooltip(trigger, content);
}

function onFocusOut(event: FocusEvent): void {
  if (tooltipState.request && tooltipState.request.trigger === event.target) hideActive();
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === "Tab") {
    tabbing = true;
    return;
  }
  if (event.key !== "Escape" || !tooltipState.request) return;
  // Esc сначала закрывает саму подсказку и не доходит до попапа под ней.
  event.stopPropagation();
  hovered = null;
  hideActive();
}

function onScroll(): void {
  hovered = null;
  hideActive();
}

function onResize(): void {
  hovered = null;
  hideActive();
}

function onWindowBlur(): void {
  hovered = null;
  hideActive();
}

function onVisibilityChange(): void {
  if (document.visibilityState === "hidden") {
    hovered = null;
    hideActive();
  }
}

function installDelegation(): void {
  if (installed) return;
  installed = true;
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  document.addEventListener("pointerup", onPointerUp, { passive: true });
  document.addEventListener("pointercancel", onPointerUp, { passive: true });
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("blur", onWindowBlur);
  document.addEventListener("visibilitychange", onVisibilityChange);
}

function applyContent(element: HTMLElement, value: TooltipValue): TooltipContent | null {
  const content = normalizeTooltip(value);
  if (content) {
    contents.set(element, content);
    element.setAttribute(TRIGGER_ATTR, "");
  } else {
    contents.delete(element);
    element.removeAttribute(TRIGGER_ATTR);
  }
  return content;
}

/** v-tooltip="'Текст'" или v-tooltip="{ title, description, lines, keys, note }". */
export const vTooltip: Directive<HTMLElement, TooltipValue> = {
  mounted(element, binding) {
    installDelegation();
    triggers.add(element);
    applyContent(element, binding.value);
  },
  updated(element, binding) {
    const content = applyContent(element, binding.value);
    if (tooltipState.request?.trigger === element) {
      if (content) showTooltip(element, content);
      else hideTooltip();
    } else if (hovered === element && !content) {
      cancelPendingShow();
    }
  },
  beforeUnmount(element) {
    triggers.delete(element);
    contents.delete(element);
    element.removeAttribute(TRIGGER_ATTR);
    if (tooltipState.request?.trigger === element) hideTooltip();
    if (hovered === element) {
      cancelPendingShow();
      hovered = null;
    }
  },
};
