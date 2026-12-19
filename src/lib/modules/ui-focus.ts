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
