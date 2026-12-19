// Рендер mermaid-диаграмм в сообщениях: ответ режется на markdown-куски и
// блоки ```mermaid```, которые рисуются отдельным компонентом. Библиотека
// тяжелая, поэтому грузится лениво при первом появлении диаграммы.

import type { ThemeName } from "../composables/useTheme";

type MermaidApi = typeof import("mermaid")["default"];

export interface MermaidSegment {
  kind: "markdown" | "mermaid";
  text: string;
}

let loader: Promise<MermaidApi> | null = null;
let initializedTheme: ThemeName | null = null;
let renderSequence = 0;

/** Делит markdown на обычные куски и блоки ```mermaid```. */
export function splitMermaidFences(markdown: string): MermaidSegment[] {
  const pattern = /```mermaid[^\n]*\n([\s\S]*?)```/g;
  const segments: MermaidSegment[] = [];
  let lastIndex = 0;
  for (const match of markdown.matchAll(pattern)) {
    const index = match.index ?? 0;
    const before = markdown.slice(lastIndex, index);
    if (before.trim().length > 0) segments.push({ kind: "markdown", text: before });
    segments.push({ kind: "mermaid", text: (match[1] ?? "").trim() });
    lastIndex = index + match[0].length;
  }
  const rest = markdown.slice(lastIndex);
  if (rest.trim().length > 0) segments.push({ kind: "markdown", text: rest });
  return segments;
}

function loadMermaid(): Promise<MermaidApi> {
  loader ??= import("mermaid").then((module) => module.default);
  return loader;
}

async function ensureInitialized(theme: ThemeName): Promise<MermaidApi> {
  const mermaid = await loadMermaid();
  // Тема mermaid задается при инициализации: при смене темы переинициализируем.
  if (initializedTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: theme === "dark" ? "dark" : "default",
      fontFamily: '"Segoe UI", system-ui, sans-serif',
    });
    initializedTheme = theme;
  }
  return mermaid;
}

/** Рисует диаграмму и возвращает SVG-разметку. */
export async function renderMermaidSvg(source: string, theme: ThemeName): Promise<string> {
  const mermaid = await ensureInitialized(theme);
  const { svg } = await mermaid.render(`mermaid-${++renderSequence}`, source);
  return fitSvgViewBox(svg);
}

const VIEWBOX_PADDING = 4;

/**
 * Mermaid иногда считает viewBox уже реального рисунка (подписи переходов
 * вылезают за границы и обрезаются). Меряем настоящий bbox в живом DOM и
 * расширяем viewBox, чтобы диаграмма целиком влезала в карточку.
 */
function fitSvgViewBox(markup: string): string {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none";
  host.innerHTML = markup;
  // getBBox работает только для элемента, который реально отрендерен в DOM.
  document.body.appendChild(host);
  const svg = host.querySelector("svg");
  if (svg) expandViewBoxToContent(svg);
  const fitted = svg ? svg.outerHTML : markup;
  host.remove();
  return fitted;
}

function expandViewBoxToContent(svg: SVGSVGElement): void {
  const viewBox = svg.viewBox.baseVal;
  if (!viewBox || viewBox.width <= 0 || viewBox.height <= 0) return;
  let box: DOMRect;
  try {
    box = svg.getBBox();
  } catch {
    return;
  }
  if (box.width <= 0 || box.height <= 0) return;

  let left = viewBox.x;
  let top = viewBox.y;
  let right = viewBox.x + viewBox.width;
  let bottom = viewBox.y + viewBox.height;
  let changed = false;
  if (box.x < left) {
    left = box.x - VIEWBOX_PADDING;
    changed = true;
  }
  if (box.y < top) {
    top = box.y - VIEWBOX_PADDING;
    changed = true;
  }
  if (box.x + box.width > right) {
    right = box.x + box.width + VIEWBOX_PADDING;
    changed = true;
  }
  if (box.y + box.height > bottom) {
    bottom = box.y + box.height + VIEWBOX_PADDING;
    changed = true;
  }
  if (!changed) return;

  const width = right - left;
  const height = bottom - top;
  svg.setAttribute("viewBox", `${left} ${top} ${width} ${height}`);
  // Внешний размер mermaid задает через inline max-width и width="100%".
  if (svg.style.maxWidth) svg.style.maxWidth = `${Math.ceil(width)}px`;
  for (const dimension of ["width", "height"] as const) {
    const value = svg.getAttribute(dimension);
    if (value && value !== "100%") {
      svg.setAttribute(dimension, `${Math.ceil(dimension === "width" ? width : height)}`);
    }
  }
}
