// Форматирование меток времени и длительностей для чата и статус-бара.

/** Время сообщения в часах и минутах: "14:05". */
export function formatClock(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

const sessionClockFormatter = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
const sessionDayFormatter = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" });

/** Короткая метка сессии: сегодня - время, иначе день, месяц и год. */
export function formatSessionMoment(timestampMs: number): string {
  const date = new Date(timestampMs);
  return date.toDateString() === new Date().toDateString()
    ? sessionClockFormatter.format(date)
    : sessionDayFormatter.format(date);
}

/** Длительность действия: "0,5 с" до 10 секунд, дальше целые секунды -
 *  "22 с", "1м 5 с", "2ч 10м" (пробел перед единицей везде одинаков). */
export function formatDuration(durationMs: number): string {
  const clamped = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  const seconds = clamped / 1000;
  if (seconds < 10) return `${seconds.toFixed(1).replace(".", ",")} с`;
  if (seconds < 60) return `${Math.round(seconds)} с`;
  return formatSeconds(Math.round(seconds));
}

/** Тикающий таймер целыми секундами: "4 с", "1м 5 с" (без дрожащих десятых). */
export function formatElapsedSeconds(durationMs: number): string {
  const clamped = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  return formatSeconds(Math.floor(clamped / 1000));
}

/** Раскладка длительности по разрядам: минуты, часы, дни, годы. */
function formatSeconds(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds} с`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}м ${totalSeconds % 60} с`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}ч ${minutes % 60}м`;
  const days = Math.floor(hours / 24);
  if (days < 365) return `${days}д ${hours % 24}ч`;
  const years = Math.floor(days / 365);
  if (years > 9999) return ">9999г";
  return `${years}г ${days - years * 365}д`;
}
