const dayMillis = 86_400_000;

export function epochDay(date: string) {
  const value = Date.parse(`${date}T00:00:00Z`) / dayMillis;
  if (!Number.isInteger(value) || dateInput(value) !== date) throw new Error('Enter a valid date.');
  return value;
}

export function dateInput(day: number) {
  return new Date(day * dayMillis).toISOString().slice(0, 10);
}

export function localDate(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

export function monthBounds(month: string) {
  const start = epochDay(`${month}-01`);
  const end = new Date(start * dayMillis);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { start, end: end.valueOf() / dayMillis };
}

export function shiftMonth(month: string, offset: number) {
  const date = new Date(monthBounds(month).start * dayMillis);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function weekStart(day: number) {
  const weekday = new Date(day * dayMillis).getUTCDay();
  return day - (weekday + 6) % 7;
}

export function formatDay(day: number, options: Intl.DateTimeFormatOptions = {
  month: 'short', day: 'numeric', year: 'numeric',
}) {
  return new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).format(day * dayMillis);
}
