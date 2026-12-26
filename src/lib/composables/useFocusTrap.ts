import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from "vue";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function focusableInside(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  );
}

/**
 * Фокус-трап модального диалога: при открытии фокус входит внутрь, Tab и
 * Shift+Tab ходят по кругу, после закрытия фокус возвращается на прежнее место.
 * Для постоянно смонтированных компонентов передается active - трап
 * включается только пока диалог показан.
 */
export function useFocusTrap(
  container: Ref<HTMLElement | null>,
  options: { initialSelector?: string; active?: Ref<boolean> } = {},
): void {
  let previousFocus: HTMLElement | null = null;
  let trapped = false;

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== "Tab") return;
    const root = container.value;
    if (!root) return;
    const focusable = focusableInside(root);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!(active instanceof HTMLElement) || !root.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  function activate(): void {
    if (trapped) return;
    const root = container.value;
    if (!root) return;
    trapped = true;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target =
      (options.initialSelector ? root.querySelector<HTMLElement>(options.initialSelector) : null) ??
      focusableInside(root)[0] ??
      root;
    if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
    target.focus();
    document.addEventListener("keydown", onKeydown, true);
  }

  function deactivate(): void {
    if (!trapped) return;
    trapped = false;
    document.removeEventListener("keydown", onKeydown, true);
    if (previousFocus?.isConnected) previousFocus.focus();
    previousFocus = null;
  }

  onMounted(() => {
    if (!options.active) {
      void nextTick(activate);
      return;
    }
    watch(
      options.active,
      (value) => {
        if (value) void nextTick(activate);
        else deactivate();
      },
      { immediate: true },
    );
  });

  onBeforeUnmount(deactivate);
}
