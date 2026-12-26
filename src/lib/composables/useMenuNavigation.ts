import { nextTick, type Ref, watch } from "vue";

interface MenuNavigationOptions {
  open: Ref<boolean>;
  menu: Ref<HTMLElement | null>;
  trigger: Ref<HTMLElement | null>;
  itemSelector: string;
  /** Выбранный пункт: на него встает фокус при открытии. */
  activeSelector?: string;
}

/**
 * Клавиатура всплывающего меню: при открытии фокус на выбранном пункте,
 * стрелки/Home/End ходят по пунктам, стрелки не меняют выбор до Enter/клика;
 * после закрытия фокус возвращается на кнопку меню.
 */
export function useMenuNavigation(options: MenuNavigationOptions): {
  onMenuKeydown: (event: KeyboardEvent) => void;
} {
  const { open, menu, trigger, itemSelector, activeSelector } = options;

  function menuItems(): HTMLElement[] {
    return Array.from(menu.value?.querySelectorAll<HTMLElement>(itemSelector) ?? []);
  }

  watch(open, async (value) => {
    if (value) {
      await nextTick();
      const selected = activeSelector ? menu.value?.querySelector<HTMLElement>(activeSelector) : null;
      (selected ?? menuItems()[0])?.focus();
      return;
    }
    trigger.value?.focus();
  });

  function focusAt(items: HTMLElement[], index: number): void {
    const count = items.length;
    const target = items[((index % count) + count) % count];
    target?.focus();
  }

  function onMenuKeydown(event: KeyboardEvent): void {
    const items = menuItems();
    if (items.length === 0) return;
    const active = document.activeElement;
    const current = items.findIndex((item) => item === active);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusAt(items, current < 0 ? 0 : current + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(items, current < 0 ? items.length - 1 : current - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusAt(items, 0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusAt(items, items.length - 1);
    }
  }

  return { onMenuKeydown };
}
