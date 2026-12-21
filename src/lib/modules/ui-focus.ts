// Перевод фокуса между зонами интерфейса по горячим клавишам.

/** Фокус на поле ввода сообщения активной сессии; с ретраями на монтаж
 *  (открытие сессии асинхронное: композер появляется не сразу). */
export function focusComposer(attempts = 10): void {
  const input = document.querySelector<HTMLTextAreaElement>(".session-area .composer .input");
  if (input) {
    input.focus();
    return;
  }
  if (attempts > 0) {
    window.setTimeout(() => focusComposer(attempts - 1), 60);
  }
}

/** Автофокус карточки не должен выхватывать фокус у поля ввода: если
 *  пользователь печатает, карточку он достигнет Tab-ом. */
export function canTakeAutofocus(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return true;
  return !active.matches("input, textarea, select, [contenteditable='true']");
}

/** Стрелки переводят фокус по кнопкам группы по кругу (обработчик на
 *  контейнере кнопок; disabled-кнопки пропускаются). */
export function onArrowNavigate(event: KeyboardEvent): void {
  if (
    event.key !== "ArrowUp" &&
    event.key !== "ArrowDown" &&
    event.key !== "ArrowLeft" &&
    event.key !== "ArrowRight"
  ) {
    return;
  }
  const container = event.currentTarget;
  if (!(container instanceof HTMLElement)) return;
  const items = Array.from(
    container.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [href]"),
  ).filter((item) => item.offsetParent !== null);
  if (items.length < 2) return;
  const index = items.findIndex((item) => item === document.activeElement || item.contains(document.activeElement));
  if (index < 0) return;
  event.preventDefault();
  const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
  const next = (index + (forward ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}
