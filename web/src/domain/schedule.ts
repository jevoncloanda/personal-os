import { Temporal } from '@js-temporal/polyfill';
import { recordRevision, recordsOf, type Recurrence, type Snapshot, type SyncedRecord } from '../cloud/sync';
import type { CloudData } from '../cloud/useSync';
import { dateInput, epochDay } from './dates';

const dayMillis = 86_400_000;
const lastDay = 2_932_896;
const firstDay = -719_162;
const epoch = Temporal.PlainDate.from('1970-01-01');
export const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function normalizeZone(zone: string) {
  return zone === 'UT' ? 'UTC' : zone.replace(/^(UTC|GMT|UT)(?=[+-])/, '');
}

function calendarDate(day: number) {
  return epoch.add({ days: day });
}

export function wallTime(instant: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(instant)
    .toZonedDateTimeISO(normalizeZone(zone)).toPlainDateTime();
}

export function localDay(instant: number, zone = viewerZone) {
  return epoch.until(wallTime(instant, zone).toPlainDate()).days;
}

function asInstant(local: Temporal.PlainDateTime, zone: string) {
  return local.toZonedDateTime(normalizeZone(zone), { disambiguation: 'compatible' }).epochMilliseconds;
}

export function scheduleInstant(
  date: string,
  time: string,
  zone: string,
  previous?: { instant: number; zone: string; dateOnly: boolean },
  dateOnly = false,
) {
  const wall = Temporal.PlainDate.from(date).toPlainDateTime(time || '00:00');
  if (previous?.zone === zone && previous.dateOnly === dateOnly) {
    const original = wallTime(previous.instant, zone);
    if (dateOnly ? original.toPlainDate().equals(wall.toPlainDate()) : original.equals(wall)) {
      return previous.instant;
    }
  }
  return asInstant(wall, zone);
}

export function scheduleFields(instant: number | null | undefined, zone: string, fallback: string) {
  if (instant == null) return { date: fallback, time: '09:00' };
  const wall = wallTime(instant, zone);
  return { date: wall.toPlainDate().toString(), time: wall.toPlainTime().toString() };
}

export function onOrAfter(rule: Recurrence, base: number, from: number) {
  const { frequency, anchorEpochDay, interval, untilEpochDay } = rule;
  if (!frequency) return base >= from && (untilEpochDay === null || base <= untilEpochDay)
    ? base : undefined;
  const target = Math.max(base, from, anchorEpochDay);
  if (target < firstDay || target > lastDay) return undefined;

  let result: number;
  if (frequency === 'DAILY' || frequency === 'WEEKLY') {
    const step = interval * (frequency === 'WEEKLY' ? 7 : 1);
    result = anchorEpochDay + Math.ceil((target - anchorEpochDay) / step) * step;
  } else {
    const anchor = calendarDate(anchorEpochDay);
    const next = calendarDate(target);
    const months = (next.year - anchor.year) * 12 + next.month - anchor.month;
    const step = interval * (frequency === 'YEARLY' ? 12 : 1);
    const candidate = Math.floor(months / step) * step;
    const at = (offset: number) => {
      // Imported intervals can be large. Test the range before adding months.
      const year = anchor.year + Math.floor((anchor.month - 1 + offset) / 12);
      return year > 9999 ? lastDay + 1 : epoch.until(anchor.add({ months: offset })).days;
    };
    result = at(candidate);
    if (result < target) result = at(candidate + step);
  }
  return result <= lastDay && (untilEpochDay === null || result <= untilEpochDay) ? result : undefined;
}

export function* occurrenceDays(rule: Recurrence, base: number, start: number, end: number) {
  let day = onOrAfter(rule, base, start);
  while (day !== undefined && day < end) {
    yield day;
    day = onOrAfter(rule, base, day + 1);
  }
}

export function completionId(id: string, series: number, day: number) {
  const encoded = btoa(Array.from(new TextEncoder().encode(id), (byte) => String.fromCharCode(byte)).join(''));
  return `${encoded.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}.${series}.${day}`;
}

export interface ScheduleItem {
  key: string;
  day: number | null;
  nominal: number | null;
  order: number;
  title: string;
  detail: string;
  complete: boolean;
  timing?: {
    firstDay: number;
    endDay: number;
    startsAt?: number;
    endsAt?: number;
  };
  record: SyncedRecord<'events'> | SyncedRecord<'reminders'>;
}

const timeLabel = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });

export function scheduleItems(snapshot: Snapshot, from: number, until: number) {
  const items: ScheduleItem[] = [];
  const completed = new Set(recordsOf(snapshot, 'reminderCompletions').map(({ id }) => id));
  const windowStart = asInstant(calendarDate(from).toPlainDateTime(), viewerZone);
  const windowEnd = asInstant(calendarDate(until).toPlainDateTime(), viewerZone);

  for (const record of recordsOf(snapshot, 'events')) {
    const event = record.data;
    const localStart = wallTime(event.startsAtMillis, event.zoneId);
    const localEnd = wallTime(event.endsAtMillis, event.zoneId);
    const base = epoch.until(localStart.toPlainDate()).days;
    const endDay = epoch.until(localEnd.toPlainDate()).days;
    const duration = localStart.until(localEnd, { largestUnit: 'hour' });
    const span = Math.max(1, endDay - base);
    const lookback = Math.min(3662, Math.max(span, Math.ceil((event.endsAtMillis - event.startsAtMillis) / dayMillis)) + 2);

    for (const day of occurrenceDays(event.recurrence, base, from - lookback, until + 2)) {
      let displayDay = day;
      let detail = 'All day';
      let order = 0;
      let timing: ScheduleItem['timing'] = { firstDay: day, endDay: day + span };
      if (event.allDay) {
        if (day >= until || day + span <= from) continue;
        if (span > 1) detail = `All day · Ends ${dateInput(day + span - 1)}`;
      } else {
        const startWall = calendarDate(day).toPlainDateTime(localStart.toPlainTime());
        const startsAt = event.recurrence.frequency === null ? event.startsAtMillis : asInstant(startWall, event.zoneId);
        const endWall = event.recurrence.frequency === null
          ? event.endsAtMillis : asInstant(startWall.add(duration), event.zoneId);
        const endsAt = endWall > startsAt ? endWall : startsAt + Math.max(1, duration.total('milliseconds'));
        if (startsAt >= windowEnd || endsAt <= windowStart) continue;
        displayDay = localDay(startsAt);
        order = startsAt;
        timing = { firstDay: displayDay, endDay: localDay(endsAt - 1) + 1, startsAt, endsAt };
        detail = `${timeLabel.format(startsAt)}–${timeLabel.format(endsAt)}`;
      }
      items.push({
        key: `event:${record.id}:${day}`,
        day: Math.max(from, displayDay),
        nominal: day,
        order,
        timing,
        title: event.title,
        detail: event.location ? `${detail} · ${event.location}` : detail,
        complete: false,
        record,
      });
    }
  }

  for (const record of recordsOf(snapshot, 'reminders')) {
    const reminder = record.data;
    if (reminder.dueAtMillis === null) {
      items.push({
        key: `reminder:${record.id}`, day: null, nominal: null, order: 0, title: reminder.title,
        detail: 'Undated', complete: reminder.completedAtMillis !== null, record,
      });
      continue;
    }
    const due = wallTime(reminder.dueAtMillis, reminder.zoneId);
    const base = epoch.until(due.toPlainDate()).days;
    const legacy = reminder.completedAtMillis === null ? undefined : onOrAfter(reminder.recurrence, base, base);

    for (const day of occurrenceDays(reminder.recurrence, base, from - 2, until + 2)) {
      const instant = reminder.recurrence.frequency === null ? reminder.dueAtMillis
        : asInstant(calendarDate(day).toPlainDateTime(due.toPlainTime()), reminder.zoneId);
      const displayDay = reminder.dateOnly ? day : localDay(instant);
      if (displayDay < from || displayDay >= until) continue;
      const id = completionId(record.id, reminder.revision, day);
      items.push({
        key: `reminder:${id}`, day: displayDay, nominal: day,
        order: reminder.dateOnly ? 0 : instant, title: reminder.title,
        timing: { firstDay: displayDay, endDay: displayDay + 1, startsAt: reminder.dateOnly ? undefined : instant },
        detail: reminder.dateOnly ? 'Date only' : timeLabel.format(instant),
        complete: day === legacy || completed.has(id), record,
      });
    }
  }

  return items.sort((a, b) => (a.day ?? Infinity) - (b.day ?? Infinity) ||
    a.order - b.order || a.title.localeCompare(b.title));
}

export function toggleReminder(cloud: CloudData, item: ScheduleItem) {
  const { record, nominal } = item;
  if (record.kind !== 'reminders') return Promise.resolve(false);
  const { data } = record;
  const id = nominal === null ? null : completionId(record.id, data.revision, nominal);
  const live = id && recordsOf(cloud.snapshot, 'reminderCompletions').find((record) => record.id === id);

  if (data.recurrence.frequency === null || id === null || (item.complete && !live)) {
    return cloud.save({
      kind: 'reminders', id: record.id, action: 'put', expectedRevision: record.revision,
      data: { ...data, completedAtMillis: item.complete ? null : Date.now() },
    });
  }
  if (live) return cloud.save({
    kind: 'reminderCompletions', action: 'delete', id, expectedRevision: live.revision,
  });
  return cloud.save({
    kind: 'reminderCompletions', action: 'put', id,
    expectedRevision: recordRevision(cloud.snapshot, 'reminderCompletions', id),
    data: { reminderId: record.id, revision: data.revision, occurrenceEpochDay: nominal!, completedAtMillis: Date.now() },
  });
}

export function readRecurrence(values: FormData, base: number | null, previous?: Recurrence, previousBase?: number | null): Recurrence {
  const frequency = String(values.get('frequency') ?? '') as NonNullable<Recurrence['frequency']> | '';
  const endDate = String(values.get('until') ?? '');
  const interval = Number(values.get('interval')) || 1;
  if (frequency && base === null) throw new Error('Recurring reminders need a due date.');
  return {
    frequency: frequency || null,
    interval: frequency ? interval : previous?.frequency === null ? previous.interval : 1,
    anchorEpochDay: base === previousBase && previous ? previous.anchorEpochDay : base ?? 0,
    untilEpochDay: frequency && endDate ? epochDay(endDate)
      : !frequency && previous?.frequency === null ? previous.untilEpochDay : null,
  };
}

export function recurrenceChanged(a: Recurrence, b: Recurrence) {
  return a.frequency !== b.frequency || a.interval !== b.interval ||
    a.anchorEpochDay !== b.anchorEpochDay || a.untilEpochDay !== b.untilEpochDay;
}
