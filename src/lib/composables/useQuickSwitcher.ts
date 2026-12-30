import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from "vue";

import { registerOverlay } from "../modules/overlay-stack";
import {
  choosePaletteItem,
  closeQuickSwitcher,
  paletteEntries,
  paletteMode,
  quickSwitcherOpen,
  type PaletteItem,
} from "../modules/quick-switcher";
import { useFocusTrap } from "./useFocusTrap";

interface SwitcherElements {
  dialog: Ref<HTMLElement | null>;
  list: Ref<HTMLElement | null>;
}

export interface PaletteGroup {
  kind: "command" | "session";
  label: string;
  items: Array<{ entry: PaletteItem; index: number }>;
}

function isDisabled(item: PaletteItem): boolean {
  return item.kind === "command" && item.disabled;
}

/** Состояние окна палитры: фильтр, выбранная строка, клавиши. */
export function useQuickSwitcher(elements: SwitcherElements) {
  const query = ref("");
  const activeIndex = ref(0);
  const entries = computed(() => paletteEntries(query.value, paletteMode.value));
  const groups = computed<PaletteGroup[]>(() => {
    const commandItems: PaletteGroup["items"] = [];
    const sessionItems: PaletteGroup["items"] = [];
    entries.value.forEach((entry, index) => {
      if (entry.kind === "command") commandItems.push({ entry, index });
      else sessionItems.push({ entry, index });
    });
    const commands: PaletteGroup = { kind: "command", label: "Команды", items: commandItems };
    const sessions: PaletteGroup = { kind: "session", label: "Сессии", items: sessionItems };
    return paletteMode.value === "commands" ? [commands, sessions] : [sessions, commands];
  });
  const activeOptionId = computed(() =>
    entries.value[activeIndex.value] ? `switcher-option-${activeIndex.value}` : undefined,
  );
  useFocusTrap(elements.dialog, {
    initialSelector: ".switcher-input",
    active: quickSwitcherOpen,
  });

  // Открытое окно - верхний оверлей: Esc закрывает его, а не прерывает ход.
  // Фокус в поле ставит focus trap: он запоминает прежнее место до переноса
  // фокуса и возвращает его после закрытия.
  let disposeOverlay: (() => void) | null = null;
  watch(quickSwitcherOpen, (open) => {
    disposeOverlay?.();
    disposeOverlay = null;
    if (!open) return;
    disposeOverlay = registerOverlay(closeQuickSwitcher);
    query.value = "";
    activeIndex.value = 0;
  });
  onBeforeUnmount(() => disposeOverlay?.());

  watch(query, () => {
    activeIndex.value = 0;
  });
  watch(paletteMode, () => {
    activeIndex.value = 0;
  });
  watch(entries, (list) => {
    if (activeIndex.value >= list.length) activeIndex.value = Math.max(0, list.length - 1);
  });

  /** Ближайшая доступная строка в направлении стрелки; недоступные пропускаем. */
  function nextEnabledIndex(from: number, step: 1 | -1): number {
    const list = entries.value;
    const total = list.length;
    if (total === 0) return from;
    for (let offset = 1; offset <= total; offset += 1) {
      const index = (((from + step * offset) % total) + total) % total;
      const item = list[index];
      if (item && !isDisabled(item)) return index;
    }
    return from;
  }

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
      activeIndex.value = nextEnabledIndex(activeIndex.value, step);
      revealActive();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries.value[activeIndex.value];
      if (entry) void choosePaletteItem(entry);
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
    if (entry) void choosePaletteItem(entry);
  }

  /** Наведение меняет выбор только при реальном движении мыши: прокрутка
   *  списка под неподвижным курсором не должна перебивать стрелки. */
  function hoverItem(index: number): void {
    const entry = entries.value[index];
    if (!entry || isDisabled(entry)) return;
    if (activeIndex.value !== index) activeIndex.value = index;
  }

  return { query, activeIndex, entries, groups, activeOptionId, onInputKeydown, select, hoverItem };
}
