// Стек открытых всплывающих слоев (меню, поповеры, диалоги): Esc закрывает
// верхний слой и не доходит до глобального обработчика, который прерывает ход.
// Слои регистрируются при открытии и снимаются при закрытии.

interface OverlayEntry {
  id: number;
  close: () => void;
}

const overlays: OverlayEntry[] = [];
let nextOverlayId = 1;

/** Регистрирует открытый оверлей; возвращает отписку при его закрытии. */
export function registerOverlay(close: () => void): () => void {
  const entry: OverlayEntry = { id: nextOverlayId++, close };
  overlays.push(entry);
  return () => {
    const index = overlays.findIndex((item) => item.id === entry.id);
    if (index >= 0) overlays.splice(index, 1);
  };
}

/** Закрывает верхний открытый оверлей; true - Esc обработан оверлеем. */
export function closeTopOverlay(): boolean {
  const top = overlays[overlays.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

/** Есть ли открытые всплывающие слои: их не стоит трогать глобальными хоткеями. */
export function hasOpenOverlay(): boolean {
  return overlays.length > 0;
}
