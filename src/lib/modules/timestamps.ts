// Форматирование меток времени и длительностей для чата и статус-бара.

/** Время сообщения в часах и минутах: "14:05". */
export function formatClock(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Длительность действия: "0.5с", "12.3с", "1м 5с", "2ч 10м", "3д 4ч", "317г 35д". */
export function formatDuration(durationMs: number): string {
  const clamped = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  const tenths = Math.round(clamped / 100) / 10;
  if (tenths < 60) return `${tenths.toFixed(1)}с`;
  return formatSeconds(Math.round(clamped / 1000));
}

/** Тикающий таймер целыми секундами: "4с", "1м 5с" (без дрожащих десятых). */
export function formatElapsedSeconds(durationMs: number): string {
  const clamped = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  return formatSeconds(Math.floor(clamped / 1000));
}

/** Раскладка длительности по разрядам: минуты, часы, дни, годы. */
function formatSeconds(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds}с`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}м ${totalSeconds % 60}с`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}ч ${minutes % 60}м`;
  const days = Math.floor(hours / 24);
  if (days < 365) return `${days}д ${hours % 24}ч`;
  const years = Math.floor(days / 365);
  if (years > 9999) return ">9999г";
  return `${years}г ${days - years * 365}д`;
}
