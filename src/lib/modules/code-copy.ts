// Копирование кода из чата: кнопка "копировать" у блоков кода и
// буфер обмена с запасным путем для WebView без Clipboard API.

import { ICON_PATHS, type IconName } from "./icons";

function iconSvg(name: IconName): string {
  const paths = ICON_PATHS[name].map((d) => `<path d="${d}"/>`).join("");
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

/** Копирует текст в буфер; при отказе Clipboard API - запасной путь. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

/**
 * Оборачивает каждый блок кода в контейнер и добавляет кнопку "Копировать".
 * Контейнер нужен, чтобы кнопка не уезжала при горизонтальной прокрутке кода.
 */
export function enhanceCodeBlocks(container: HTMLElement): void {
  const blocks = container.querySelectorAll<HTMLPreElement>("pre");
  for (const pre of blocks) {
    if (pre.parentElement?.classList.contains("code-wrap")) continue;
    if (pre.closest(".mermaid-block")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "code-wrap";
    pre.parentNode?.insertBefore(wrapper, pre);
    wrapper.appendChild(pre);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.title = "Копировать";
    button.setAttribute("aria-label", "Копировать");
    button.innerHTML = iconSvg("copy");
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const code = pre.querySelector("code");
      const text = (code ?? pre).textContent ?? "";
      if (!(await copyText(text))) return;
      button.innerHTML = iconSvg("check");
      button.classList.add("copied");
      button.title = "Скопировано";
      button.setAttribute("aria-label", "Скопировано");
      window.setTimeout(() => {
        button.innerHTML = iconSvg("copy");
        button.classList.remove("copied");
        button.title = "Копировать";
        button.setAttribute("aria-label", "Копировать");
      }, 1500);
    });
    wrapper.appendChild(button);
  }
}
