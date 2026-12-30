// Глушит браузерные горячие клавиши WebView (печать, поиск, обновление,
// сохранение, исходный код, devtools), чтобы приложение вело себя как
// нативное. Наши собственные сочетания (Ctrl+B, Ctrl+Shift+E, Alt+Стрелки
// для вкладок, Ctrl+=/- для масштаба) обрабатываются отдельно и сюда не
// попадают.

// F3 не глушим: при открытом поиске по сессии она листает совпадения (App.vue).
const BLOCKED_CODES = new Set(["F5", "F7", "F12"]);

/** Ctrl+<клавиша>, которые WebView трактует по-браузерному. */
const BLOCKED_CTRL_CODES = new Set([
  "KeyG", // следующее совпадение поиска
  "KeyS", // сохранить страницу
  "KeyU", // исходный код
  "KeyO", // открыть файл
  "KeyH", // история
  "KeyJ", // загрузки
  // Ctrl+F обрабатывается в App.vue: поиск по текущей сессии.
  // Ctrl+K обрабатывается в App.vue: палитра команд.
  // Ctrl+P обрабатывается в App.vue: быстрый переход к сессии.
  // Ctrl+R обрабатывается в SessionView: перечитать историю сессии.
  // Ctrl+W обрабатывается в App.vue: закрывает активную вкладку сессии.
]);

const BLOCKED_CTRL_SHIFT_CODES = new Set([
  "KeyI", // devtools
  "KeyJ", // консоль
  "KeyC", // инспектор
  "KeyP", // печать
  "KeyR", // жесткое обновление
]);

function isBlockedShortcut(event: KeyboardEvent): boolean {
  if (BLOCKED_CODES.has(event.code)) return true;
  if (!event.ctrlKey) return false;
  if (event.shiftKey) return BLOCKED_CTRL_SHIFT_CODES.has(event.code);
  return BLOCKED_CTRL_CODES.has(event.code);
}

/** Ставит защиту от браузерных сочетаний и меню; возвращает отписку. */
export function installBrowserShortcutGuard(): () => void {
  const onKeydown = (event: KeyboardEvent): void => {
    // Shift+Esc в WebView открывает встроенный диспетчер задач - не нужно.
    if (event.shiftKey && !event.ctrlKey && !event.altKey && event.code === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!isBlockedShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // Контекстное меню WebView (назад, печать, обновить) не нужно вне полей
  // ввода; в input/textarea оставляем - там живут вставка и копирование.
  const onContextMenu = (event: MouseEvent): void => {
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, [contenteditable='true']")) {
      return;
    }
    event.preventDefault();
  };
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("contextmenu", onContextMenu);
  return () => {
    window.removeEventListener("keydown", onKeydown, true);
    window.removeEventListener("contextmenu", onContextMenu);
  };
}
