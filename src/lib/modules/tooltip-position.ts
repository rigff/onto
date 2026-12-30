// Расчет положения всплывающей подсказки относительно триггера: сторона,
// координаты в окне и смещение стрелки. Чистая функция без DOM.

export type TooltipSide = "top" | "bottom";

export interface TooltipAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface TooltipBox {
  width: number;
  height: number;
}

export interface TooltipViewport {
  width: number;
  height: number;
}

export interface TooltipLayout {
  left: number;
  top: number;
  side: TooltipSide;
  /** Смещение стрелки от левого края плашки. */
  arrowLeft: number;
}

/** Зазор между триггером и плашкой: на столько же стрелка выходит за край. */
const GAP = 6;
const VIEWPORT_PADDING = 8;
const ARROW_EDGE = 11;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Сторона по умолчанию - сверху (как в shadcn); снизу - если сверху не влезает. */
export function layoutTooltip(
  anchor: TooltipAnchor,
  box: TooltipBox,
  viewport: TooltipViewport,
): TooltipLayout {
  const center = anchor.left + anchor.width / 2;
  const maxLeft = Math.max(VIEWPORT_PADDING, viewport.width - box.width - VIEWPORT_PADDING);
  const left = clamp(center - box.width / 2, VIEWPORT_PADDING, maxLeft);
  const spaceTop = anchor.top - GAP;
  const spaceBottom = viewport.height - anchor.bottom - GAP;
  const side: TooltipSide = spaceTop >= box.height || spaceTop >= spaceBottom ? "top" : "bottom";
  const rawTop = side === "top" ? anchor.top - GAP - box.height : anchor.bottom + GAP;
  const top = clamp(rawTop, VIEWPORT_PADDING, viewport.height - box.height - VIEWPORT_PADDING);
  const arrowLeft = clamp(center - left, ARROW_EDGE, box.width - ARROW_EDGE);
  return { left, top, side, arrowLeft };
}
