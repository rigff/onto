import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from "vue";

import { registerOverlay } from "../modules/overlay-stack";
import {
  chooseSwitcherEntry,
  closeQuickSwitcher,
  quickSwitcherOpen,
  switcherEntries,
} from "../modules/quick-switcher";
import { useFocusTrap } from "./useFocusTrap";

interface SwitcherElements {
  dialog: Ref<HTMLElement | null>;
  input: Ref<HTMLInputElement | null>;
  list: Ref<HTMLElement | null>;
}

/** Состояние окна быстрого перехода: фильтр, выбранная строка, клавиши. */
export function useQuickSwitcher(elements: SwitcherElements) {
  const query = ref("");
  const activeIndex = ref(0);
  const entries = computed(() => switcherEntries(query.value));
  useFocusTrap(elements.dialog, {
    initialSelector: ".switcher-input",
    active: quickSwitcherOpen,
  });

  // Открытое окно - верхний оверлей: Esc закрывает его, а не прерывает ход.
  let disposeOverlay: (() => void) | null = null;
  watch(quickSwitcherOpen, async (open) => {
    disposeOverlay?.();
    disposeOverlay = null;
    if (!open) return;
    disposeOverlay = registerOverlay(closeQuickSwitcher);
    query.value = "";
    activeIndex.value = 0;
    await nextTick();
    elements.input.value?.focus();
  });
  onBeforeUnmount(() => disposeOverlay?.());

  watch(query, () => {
    activeIndex.value = 0;
  });

  function revealActive(): void {
    void nextTick(() => {
      elements.list.value
        ?.querySelector<HTMLElement>(".switcher-item.active")
        ?.scrollIntoView({ block: "nearest" });
    });
  }

  function onInputKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const total = entries.value.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (total === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      activeIndex.value = (activeIndex.value + step + total) % total;
      revealActive();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries.value[activeIndex.value];
      if (entry) void chooseSwitcherEntry(entry);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeQuickSwitcher();
    }
  }

  function select(index: number): void {
    const entry = entries.value[index];
    if (entry) void chooseSwitcherEntry(entry);
  }

  return { query, activeIndex, entries, onInputKeydown, select };
}
