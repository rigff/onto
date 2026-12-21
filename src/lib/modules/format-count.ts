// Числа со счетчиков в ленте: разряды через неразрывный пробел (13 218).

/** 13218 -> "13 218"; локаль ru-RU дает неразрывный пробел между разрядами. */
export function formatCount(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("ru-RU");
}
