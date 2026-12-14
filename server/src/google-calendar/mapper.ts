import { dayMillis, firstDay, lastDay, type RecordData, type Recurrence } from '../sync/records.js';
import type { GoogleEvent } from './google.js';

export const defaultZone = 'Asia/Jakarta';
const epoch = Temporal.PlainDate.from('1970-01-01');
const basicDate = (date: Temporal.PlainDate) => date.toString().replaceAll('-', '');
const dayNumber = (date: Temporal.PlainDate) => epoch.until(date).days;
const dateAt = (day: number) => epoch.add({ days: day });
const isoTime = (time: number) => new Date(time).toISOString();
const local = (time: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone);

export type ScheduleKind = 'events' | 'reminders';
type Schedule =
  | { kind: 'events'; data: RecordData['events'] }
  | { kind: 'reminders'; data: RecordData['reminders'] };

function normalizeZone(zone: string) {
  return zone === 'UT' ? 'UTC' : zone.replace(/^(UTC|GMT|UT)(?=[+-])/, '');
}

function googleZone(zone: string) {
  if (zone === '+07:00') return defaultZone;
  if (/^[+-]\d{2}:00$/.test(zone)) {
    const hours = -Number(zone.slice(0, 3));
    return hours === 0 ? 'Etc/UTC' : `Etc/GMT${hours > 0 ? '+' : ''}${hours}`;
  }
  if (!/^[+-]/.test(zone)) return zone;
  return undefined;
}

function calendarRule(start: Temporal.PlainDate, frequency: Recurrence['frequency']) {
  if (frequency !== 'MONTHLY' && frequency !== 'YEARLY') return [];
  const fields = frequency === 'YEARLY' ? [`BYMONTH=${start.month}`] : [];
  if (start.day > 28) {
    const days = Array.from({ length: start.day - 27 }, (_, index) => index + 28);
    fields.push(`BYMONTHDAY=${days.join(',')}`, 'BYSETPOS=-1');
  }
  return fields;
}

function outboundRecurrence(rule: Recurrence, start: Temporal.ZonedDateTime, allDay: boolean) {
  if (rule.frequency === null) return [];
  const date = start.toPlainDate();
  if (rule.anchorEpochDay !== dayNumber(date)) {
    throw new Error('Google Calendar cannot export a series with a different anchor date');
  }
  const fields = [`FREQ=${rule.frequency}`, `INTERVAL=${rule.interval}`,
    ...calendarRule(date, rule.frequency)];
  if (rule.untilEpochDay !== null) {
    const until = dateAt(rule.untilEpochDay);
    const bound = allDay ? basicDate(until) : until.toZonedDateTime({
      timeZone: start.timeZoneId, plainTime: start.toPlainTime(),
    }).toInstant().toString({ smallestUnit: 'second' }).replace(/[-:]/g, '');
    fields.push('UNTIL=' + bound);
  }
  return ['RRULE:' + fields.join(';')];
}

function inboundRecurrence(
  lines: string[],
  start: Temporal.ZonedDateTime,
  allDay: boolean,
): Recurrence | undefined {
  const date = start.toPlainDate();
  const anchorEpochDay = dayNumber(date);
  if (!lines.length) return { frequency: null, interval: 1, anchorEpochDay, untilEpochDay: null };
  if (lines.length !== 1 || !lines[0].startsWith('RRULE:')) return undefined;
  const rule = new Map(lines[0].slice(6).split(';').map((part) => {
    const [field, value] = part.split('=');
    return [field, value];
  }));
  const frequency = rule.get('FREQ');
  if (frequency !== 'DAILY' && frequency !== 'WEEKLY' &&
      frequency !== 'MONTHLY' && frequency !== 'YEARLY') return undefined;
  for (const field of calendarRule(date, frequency)) {
    const [key, value] = field.split('=');
    // YEARLY also defaults to DTSTART's month in Google.
    if (key === 'BYMONTH' && !rule.has(key)) continue;
    if (rule.get(key) !== value) return undefined;
    rule.delete(key);
  }
  if ([...rule.keys()].some((key) => !['FREQ', 'INTERVAL', 'UNTIL', 'WKST'].includes(key))) {
    return undefined;
  }
  const interval = Number(rule.get('INTERVAL') ?? 1);
  if (!Number.isInteger(interval) || interval < 1 || interval > 1000) return undefined;
  const until = rule.get('UNTIL');
  let untilEpochDay = null;
  if (until && allDay) {
    untilEpochDay = dayNumber(Temporal.PlainDate.from(until));
  } else if (until && /^\d{8}T\d{6}Z$/.test(until)) {
    const bound = Temporal.Instant.from(until).toZonedDateTimeISO(start.timeZoneId);
    untilEpochDay = dayNumber(bound.toPlainDate());
    if (Temporal.PlainTime.compare(bound.toPlainTime(), start.toPlainTime()) < 0) untilEpochDay--;
  } else if (until) {
    return undefined;
  }
  if (untilEpochDay !== null && untilEpochDay < anchorEpochDay) return undefined;
  return { frequency, interval, anchorEpochDay, untilEpochDay };
}

export function porosToGoogleEvent(id: string, schedule: Schedule): Partial<GoogleEvent> | null {
  const { data } = schedule;
  const zone = normalizeZone(data.zoneId || defaultZone);
  const timeZone = googleZone(zone);
  const start = schedule.kind === 'events' ? schedule.data.startsAtMillis : schedule.data.dueAtMillis;
  if (start === null) return null;
  const allDay = schedule.kind === 'events' ? schedule.data.allDay : schedule.data.dateOnly;
  const localStart = local(start, zone);
  if (data.recurrence.frequency && !timeZone && !allDay) {
    throw new Error('Google Calendar requires a named timezone for timed recurring events');
  }
  const end = schedule.kind === 'events' ? schedule.data.endsAtMillis : start + 30 * 60_000;
  const date = localStart.toPlainDate();
  const endDate = schedule.kind === 'events' ? local(end, zone).toPlainDate() : date.add({ days: 1 });
  const exclusive = Temporal.PlainDate.compare(date, endDate) < 0 ? endDate : date.add({ days: 1 });
  return {
    summary: data.title,
    description: data.notes,
    ...(schedule.kind === 'events' && { location: schedule.data.location }),
    start: allDay ? { date: date.toString() } : { dateTime: isoTime(start), timeZone },
    end: allDay ? { date: exclusive.toString() } : { dateTime: isoTime(end), timeZone },
    recurrence: outboundRecurrence(data.recurrence, localStart, allDay),
    extendedProperties: { private: { poros_id: id, poros_kind: schedule.kind } },
  };
}

function timed(value: string, zone: string) {
  if (/(?:Z|[+-]\d\d:\d\d)$/i.test(value)) {
    return Temporal.Instant.from(value).epochMilliseconds;
  }
  return Temporal.PlainDateTime.from(value).toZonedDateTime(zone).epochMilliseconds;
}

const clean = (value = '') => value.toWellFormed().replaceAll('\0', '').slice(0, 8192).toWellFormed();

export function googleEventToPoros(
  event: GoogleEvent,
  fallbackZone = defaultZone,
): RecordData['events'] | undefined {
  if (event.status === 'cancelled' || event.recurringEventId ||
      (event.eventType && event.eventType !== 'default') || !event.start) return undefined;
  try {
    const zoneId = event.start.timeZone || fallbackZone;
    const zone = normalizeZone(zoneId);
    const allDay = Boolean(event.start.date);
    let startsAtMillis: number;
    let endsAtMillis: number;
    if (event.start.date) {
      const date = Temporal.PlainDate.from(event.start.date);
      const exclusive = event.end?.date ? Temporal.PlainDate.from(event.end.date) : date.add({ days: 1 });
      startsAtMillis = date.toZonedDateTime(zone).epochMilliseconds;
      endsAtMillis = exclusive.toZonedDateTime(zone).epochMilliseconds;
    } else {
      if (!event.start.dateTime) return undefined;
      startsAtMillis = timed(event.start.dateTime, zone);
      endsAtMillis = event.end?.dateTime
        ? timed(event.end.dateTime, event.end.timeZone || zone)
        : startsAtMillis + 30 * 60_000;
    }
    const minInstant = firstDay * dayMillis;
    const maxInstant = (lastDay + 1) * dayMillis - 1;
    if (endsAtMillis <= startsAtMillis || startsAtMillis < minInstant || endsAtMillis > maxInstant ||
        Math.floor((endsAtMillis - startsAtMillis) / dayMillis) > 3660) {
      return undefined;
    }
    const recurrence = inboundRecurrence(event.recurrence ?? [], local(startsAtMillis, zone), allDay);
    if (!recurrence) return undefined;
    const title = clean(event.summary);
    return {
      title: title.trim() ? title : '(No title)',
      notes: clean(event.description),
      location: clean(event.location),
      startsAtMillis, endsAtMillis, zoneId, allDay, recurrence, revision: 0,
    };
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
