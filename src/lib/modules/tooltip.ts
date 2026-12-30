// Активная подсказка: одна на все приложение. Директива v-tooltip кладет
// сюда содержимое и якорь, TooltipHost рисует плашку в стиле shadcn/ui.
// Подсказка умеет быть не только строкой: заголовок, описание, пункты,
// клавиши-капсулы и примечание (например, причина недоступности).

import { reactive } from "vue";

import type { TooltipAnchor } from "./tooltip-position";

export const TOOLTIP_ID = "onto-tooltip";

export interface TooltipContent {
  /** Короткий заголовок: что это за элемент. */
  title?: string;
  /** Пояснение; переносы строк сохраняются. */
  description?: string;
  /** Короткие пункты списком (без маркеров в тексте). */
  lines?: string[];
  /** Сочетания клавиш и кнопок мыши: рисуются капсулами. */
  keys?: string[];
  /** Причина недоступности или важное примечание. */
  note?: string;
}

export type TooltipValue = string | TooltipContent | null | undefined;

export interface TooltipRequest {
  /** Элемент-триггер: пока плашка видна, он ссылается на нее через aria-describedby. */
  trigger: HTMLElement;
  content: TooltipContent;
  anchor: TooltipAnchor;
}

export const tooltipState = reactive<{ request: TooltipRequest | null }>({ request: null });

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Приводит строку или объект к структуре плашки; пустое значение - null. */
export function normalizeTooltip(value: TooltipValue): TooltipContent | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const text = value.trim();
    return text ? { description: text } : null;
  }
  const lines = Array.isArray(value.lines) ? value.lines.map(clean).filter(Boolean) : [];
  const keys = Array.isArray(value.keys) ? value.keys.map(clean).filter(Boolean) : [];
  const content: TooltipContent = {
    title: clean(value.title) || undefined,
    description: clean(value.description) || undefined,
    lines: lines.length > 0 ? lines : undefined,
    keys: keys.length > 0 ? keys : undefined,
    note: clean(value.note) || undefined,
  };
  if (!content.title && !content.description && !content.lines && !content.keys && !content.note) {
    return null;
  }
  return content;
}

/** Плоский текст подсказки для атрибутов и скринридеров. */
export function tooltipPlainText(content: TooltipContent): string {
  return [content.title, content.description, ...(content.lines ?? []), content.note]
    .filter(Boolean)
    .join("\n");
}

function clearDescribedBy(): void {
  const trigger = tooltipState.request?.trigger;
  if (trigger?.getAttribute("aria-describedby") === TOOLTIP_ID) {
    trigger.removeAttribute("aria-describedby");
  }
}

/** Показывает подсказку у элемента; повторный вызов обновляет содержимое и якорь. */
export function showTooltip(trigger: HTMLElement, content: TooltipContent): void {
  const rect = trigger.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    hideTooltip();
    return;
  }
  if (tooltipState.request?.trigger !== trigger) clearDescribedBy();
  if (trigger.getAttribute("aria-describedby") !== TOOLTIP_ID) {
    trigger.setAttribute("aria-describedby", TOOLTIP_ID);
  }
  tooltipState.request = {
    trigger,
    content,
    anchor: {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    },
  };
}

export function hideTooltip(): void {
  if (!tooltipState.request) return;
  clearDescribedBy();
  tooltipState.request = null;
}
