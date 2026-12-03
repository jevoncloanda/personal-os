import { createHash } from 'node:crypto';
import { and, eq, gte, lt, type SQLWrapper } from 'drizzle-orm';
import type { DatabaseTransaction } from '../db/client.js';
import type { calendarSubscriptions } from '../db/schema.js';
import {
  events, reminders, reminderCompletions, subscriptions, subscriptionPayments, syncRecords,
} from '../db/sync-schema.js';
import { calendarOnOrAfter } from '../sync/calendar.js';
import { dayMillis, type Recurrence, type RecordData } from '../sync/records.js';

const maxSeries = 1000;
const maxExceptions = 20_000;
const maxOccurrences = 2500;
const maxBytes = 768 * 1024;
const epoch = Temporal.PlainDate.from('1970-01-01');

function zoneId(zone: string) {
  return zone === 'UT' ? 'UTC' : zone.replace(/^(UTC|GMT|UT)(?=[+-])/, '');
}

function local(timestamp: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(timestamp).toZonedDateTimeISO(zone).toPlainDateTime();
}

function date(day: number) {
  return epoch.add({ days: day });
}

function epochDay(value: Temporal.PlainDateTime) {
  return epoch.until(value.toPlainDate()).days;
}

function instant(value: Temporal.PlainDateTime, zone: string) {
  // The Temporal default matches Java atZone: shift gaps forward, choose the earlier overlap.
  return value.toZonedDateTime(zone).epochMilliseconds;
}

function utc(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
}

function dateValue(day: number) {
  return date(day).toString().replaceAll('-', '');
}

function text(value: string) {
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[;,]/g, '\\$&');
}

function fold(line: string) {
  let result = '';
  let width = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (width + bytes > 75) {
      result += '\r\n ';
      width = 1;
    }
    result += character;
    width += bytes;
  }
  return result + '\r\n';
}

function* occurrenceDays(rule: Recurrence, base: number, from: number, until: number) {
  let day = calendarOnOrAfter(rule, base, from);
  while (day !== undefined && day < until) {
    yield day;
    day = calendarOnOrAfter(rule, base, day + 1);
  }
}

type Kind = 'events' | 'reminders' | 'subscriptions';
type Versioned = { id: string; revision: bigint; recurrence: Recurrence };
type EventFields = Versioned & Pick<RecordData['events'],
  'title' | 'zoneId' | 'startsAtMillis' | 'endsAtMillis' | 'allDay'>;
type ReminderFields = Versioned & Pick<RecordData['reminders'],
  'title' | 'zoneId' | 'dueAtMillis' | 'completedAtMillis' | 'dateOnly'> & { seriesRevision: number };
type RenewalFields = Versioned & Pick<RecordData['subscriptions'], 'name' | 'nextDueEpochDay'>;
type Occurrence = { day: number; allDay: boolean; start: number; end?: number };

function* eventOccurrences(row: EventFields, from: number, until: number) {
  const zone = zoneId(row.zoneId);
  const start = local(row.startsAtMillis, zone);
  const end = local(row.endsAtMillis, zone);
  const base = epochDay(start);
  const dateSpan = Math.max(1, epochDay(end) - base);
  const wallDuration = start.until(end, { largestUnit: 'hour' });
  // Seek across the duration so an event that starts before the window can still overlap it.
  const lookback = Math.min(3662, Math.max(dateSpan, Math.ceil(
    (row.endsAtMillis - row.startsAtMillis) / dayMillis,
  )) + 2);
  for (const day of occurrenceDays(row.recurrence, base, from - lookback, until + 2)) {
    if (row.allDay) {
      if (day < until && day + dateSpan > from) {
        yield { day, allDay: true, start: day, end: day + dateSpan };
      }
    } else {
      const wallStart = date(day).toPlainDateTime(start.toPlainTime());
      const startsAt = instant(wallStart, zone);
      const wallEnd = instant(wallStart.add(wallDuration), zone);
      const endsAt = wallEnd > startsAt
        ? wallEnd
        : startsAt + Math.max(1, wallDuration.total('milliseconds'));
      if (startsAt < until * dayMillis && endsAt > from * dayMillis) {
        yield { day, allDay: false, start: startsAt, end: endsAt };
      }
    }
  }
}

function* reminderOccurrences(
  row: ReminderFields, completed: ReadonlySet<string>, from: number, until: number,
) {
  if (row.dueAtMillis === null || (row.recurrence.frequency === null && row.completedAtMillis !== null)) {
    return;
  }
  const zone = zoneId(row.zoneId);
  const due = local(row.dueAtMillis, zone);
  const base = epochDay(due);
  const legacy = row.completedAtMillis === null ? undefined : calendarOnOrAfter(row.recurrence, base, base);
  for (const day of occurrenceDays(row.recurrence, base, from - 2, until + 2)) {
    if (day === legacy || completed.has(JSON.stringify([row.id, row.seriesRevision, day]))) continue;
    const start = row.dateOnly ? day : instant(date(day).toPlainDateTime(due.toPlainTime()), zone);
    const utcDay = row.dateOnly ? day : Math.floor(start / dayMillis);
    if (utcDay >= from && utcDay < until) yield { day, allDay: row.dateOnly, start };
  }
}

function* renewals(row: RenewalFields, paid: ReadonlySet<string>, today: number, until: number) {
  // The same anchored, clamped recurrence and lower bound used by Poros renewals.
  for (const day of occurrenceDays(row.recurrence, row.nextDueEpochDay, today, until)) {
    if (!paid.has(JSON.stringify([row.id, day]))) yield { day, allDay: true, start: day };
  }
}

function eventComponent(owner: string, stamp: string, kind: Kind, row: Versioned,
  title: string, occurrence: Occurrence) {
  const uid = createHash('sha256').update(JSON.stringify([
    owner, kind, row.id, row.recurrence.frequency === null ? null : occurrence.day,
  ])).digest('hex') + '@calendar.poros';
  const { allDay, start, end } = occurrence;
  const lines = [
    'BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp,
    'SEQUENCE:' + (row.revision > 2147483647n ? 2147483647n : row.revision),
    'SUMMARY:' + text(title),
    allDay ? 'DTSTART;VALUE=DATE:' + dateValue(start) : 'DTSTART:' + utc(start),
  ];
  if (end !== undefined) {
    lines.push(allDay ? 'DTEND;VALUE=DATE:' + dateValue(end)
      : 'DTEND:' + utc(Math.max(end, Math.floor(start / 1000) * 1000 + 1000)));
  }
  return [...lines, 'END:VEVENT'].map(fold).join('');
}

export async function calendarFeed(
  tx: DatabaseTransaction, subscription: typeof calendarSubscriptions.$inferSelect,
  now = new Date(),
) {
  const owner = subscription.userId;
  const today = Math.floor(now.getTime() / dayMillis);
  const from = today - 30;
  const until = today + 181;
  const stamp = utc(now.getTime());
  const version = (kind: Kind, id: SQLWrapper) => and(
    eq(syncRecords.userId, owner), eq(syncRecords.kind, kind), eq(syncRecords.recordId, id),
    eq(syncRecords.deleted, false),
  );
  const revision = syncRecords.revision;
  const parts = ['BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Poros//Private Calendar//EN\r\n'];
  const footer = 'END:VCALENDAR\r\n';
  let bytes = Buffer.byteLength(parts[0] + footer);
  function append(kind: Kind, row: Versioned, title: string, occurrences: Iterable<Occurrence>) {
    for (const occurrence of occurrences) {
      const component = eventComponent(owner, stamp, kind, row, title, occurrence);
      bytes += Buffer.byteLength(component);
      if (parts.length > maxOccurrences || bytes > maxBytes) return false;
      parts.push(component);
    }
    return true;
  }

  if (subscription.includeEvents) {
    const { id, title, zoneId, startsAtMillis, endsAtMillis, allDay, recurrence } = events;
    const rows = await tx.select({ id, title, zoneId, startsAtMillis, endsAtMillis, allDay, recurrence, revision })
      .from(events).innerJoin(syncRecords, version('events', id))
      .where(eq(events.userId, owner)).orderBy(id).limit(maxSeries + 1);
    if (rows.length > maxSeries) return undefined;
    for (const row of rows) {
      if (!append('events', row, row.title, eventOccurrences(row, from, until))) return undefined;
    }
  }
  if (subscription.includeReminders) {
    const { id, title, zoneId, dueAtMillis, completedAtMillis, dateOnly, recurrence } = reminders;
    const rows = await tx.select({
      id, title, zoneId, dueAtMillis, completedAtMillis, dateOnly, recurrence, revision,
      seriesRevision: reminders.revision,
    }).from(reminders).innerJoin(syncRecords, version('reminders', id))
      .where(eq(reminders.userId, owner)).orderBy(id).limit(maxSeries + 1);
    if (rows.length > maxSeries) return undefined;
    const { reminderId, revision: seriesRevision, occurrenceEpochDay } = reminderCompletions;
    const completions = await tx.select({ reminderId, seriesRevision, occurrenceEpochDay })
      .from(reminderCompletions).where(and(eq(reminderCompletions.userId, owner),
        gte(occurrenceEpochDay, from - 2), lt(occurrenceEpochDay, until + 2))).limit(maxExceptions + 1);
    if (completions.length > maxExceptions) return undefined;
    const completed = new Set(completions.map((row) => JSON.stringify([
      row.reminderId, row.seriesRevision, row.occurrenceEpochDay,
    ])));
    for (const row of rows) {
      if (!append('reminders', row, row.title, reminderOccurrences(row, completed, from, until))) return undefined;
    }
  }
  if (subscription.includeRenewals) {
    const { id, name, nextDueEpochDay, recurrence } = subscriptions;
    const rows = await tx.select({ id, name, nextDueEpochDay, recurrence, revision })
      .from(subscriptions).innerJoin(syncRecords, version('subscriptions', id))
      .where(and(eq(subscriptions.userId, owner), eq(subscriptions.active, true),
        lt(nextDueEpochDay, until))).orderBy(id).limit(maxSeries + 1);
    if (rows.length > maxSeries) return undefined;
    const { subscriptionId, dueEpochDay } = subscriptionPayments;
    const payments = await tx.select({ subscriptionId, dueEpochDay }).from(subscriptionPayments)
      .where(and(eq(subscriptionPayments.userId, owner), gte(dueEpochDay, today),
        lt(dueEpochDay, until))).limit(maxExceptions + 1);
    if (payments.length > maxExceptions) return undefined;
    const paid = new Set(payments.map((row) => JSON.stringify([row.subscriptionId, row.dueEpochDay])));
    for (const row of rows) {
      if (!append('subscriptions', row, 'Renewal: ' + row.name, renewals(row, paid, today, until))) return undefined;
    }
  }
  return parts.join('') + footer;
}
