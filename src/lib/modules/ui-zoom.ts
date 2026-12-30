// Текущий масштаб интерфейса: CSS zoom на корне (useUiScale). Размеры из
// getBoundingClientRect приходят умноженными на zoom (визуальные пиксели),
// а scrollTop, clientHeight и CSS-стили - в логических; перед смешиванием
// координаты rect делим на масштаб.

export function uiZoom(): number {
  if (typeof document === "undefined") return 1;
  const raw = Number.parseFloat(getComputedStyle(document.documentElement).zoom);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}
