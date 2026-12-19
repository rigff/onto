// Форматирование меток времени и длительностей для чата и статус-бара.

/** Время сообщения в часах и минутах: "14:05". */
export function formatClock(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Длительность действия: "0.5с", "12.3с", "1м 5с". */
export function formatDuration(durationMs: number): string {
  const clamped = Math.max(0, durationMs);
  if (clamped < 60_000) return `${(clamped / 1000).toFixed(1)}с`;
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.round((clamped % 60_000) / 1000);
  return `${minutes}м ${seconds}с`;
}
