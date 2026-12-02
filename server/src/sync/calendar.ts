import { requireDomain } from './conflict.js';
import { dayMillis, firstDay, lastDay, type Recurrence } from './records.js';

function date(day: number) {
  return new Date(day * dayMillis);
}

function monthIndex(day: number) {
  const value = date(day);
  return value.getUTCFullYear() * 12 + value.getUTCMonth();
}

function dayOfMonth(month: number, day: number) {
  const value = new Date(0);
  value.setUTCFullYear(Math.floor(month / 12), month % 12, day);
  return value.getTime() / dayMillis;
}

export function isCalendarMonth(start: number, endExclusive: number) {
  const month = monthIndex(start);
  return dayOfMonth(month, 1) === start && dayOfMonth(month + 1, 1) === endExclusive;
}

export function localEpochDay(timestamp: number, zone: string) {
  // Android ZoneId also accepts fixed offsets prefixed with UTC, UT, or GMT.
  const timezone = zone === 'UT' ? 'UTC' : zone.replace(/^(UTC|GMT|UT)(?=[+-])/, '');
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
      era: 'short',
    }).formatToParts(timestamp);
  } catch {
    requireDomain(false, 'invalid_time_zone');
  }
  const year = Number(parts.find(({ type }) => type === 'year')?.value);
  const month = Number(parts.find(({ type }) => type === 'month')?.value);
  const day = Number(parts.find(({ type }) => type === 'day')?.value);
  const era = parts.find(({ type }) => type === 'era')?.value;
  requireDomain(era === 'AD' && year >= 1 && year <= 9999, 'invalid_local_date');
  return dayOfMonth(year * 12 + month - 1, day);
}

// Seek by calendar units from the original anchor, including when a day clamps at month end.
export function calendarOnOrAfter(rule: Recurrence, base: number, requested: number) {
  if (rule.frequency === null) {
    return base >= requested && (rule.untilEpochDay === null || base <= rule.untilEpochDay)
      ? base
      : undefined;
  }
  const anchor = rule.anchorEpochDay;
  const target = Math.max(base, anchor, requested);
  if (target < firstDay || target > lastDay) return undefined;

  let candidate: number | undefined;
  if (rule.frequency === 'DAILY' || rule.frequency === 'WEEKLY') {
    const step = rule.interval * (rule.frequency === 'WEEKLY' ? 7 : 1);
    candidate = anchor + Math.ceil((target - anchor) / step) * step;
  } else {
    const anchorMonth = monthIndex(anchor);
    const targetMonth = monthIndex(target);
    const step = rule.interval * (rule.frequency === 'YEARLY' ? 12 : 1);
    let month = anchorMonth + Math.floor((targetMonth - anchorMonth) / step) * step;
    const anchorDay = date(anchor).getUTCDate();
    const occurrence = (position: number) => Math.min(
      dayOfMonth(position, anchorDay), dayOfMonth(position + 1, 1) - 1,
    );
    candidate = occurrence(month);
    if (candidate < target) {
      month += step;
      candidate = month <= monthIndex(lastDay) ? occurrence(month) : undefined;
    }
  }
  if (candidate !== undefined && candidate <= lastDay &&
      (rule.untilEpochDay === null || candidate <= rule.untilEpochDay)) {
    return candidate;
  }
  return undefined;
}

export function validateRecurrence(rule: Recurrence, base: number | null, importing: boolean) {
  requireDomain(rule.untilEpochDay === null || rule.untilEpochDay >= rule.anchorEpochDay,
    'invalid_recurrence');
  if (!importing) {
    requireDomain(rule.interval <= 1000 && (base !== null || rule.frequency === null) &&
      (rule.untilEpochDay === null || (base !== null && rule.untilEpochDay >= base)),
    'invalid_recurrence');
  }
}

export function sameRecurrence(first: Recurrence, second: Recurrence) {
  return first.frequency === second.frequency && first.interval === second.interval &&
    first.anchorEpochDay === second.anchorEpochDay && first.untilEpochDay === second.untilEpochDay;
}
