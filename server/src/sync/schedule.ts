import { and, eq } from 'drizzle-orm';
import { events, reminderCompletions, reminders } from '../db/sync-schema.js';
import {
  calendarOnOrAfter, localEpochDay, sameRecurrence, validateRecurrence,
} from './calendar.js';
import type { MutationContext } from './changes.js';
import { requireDomain } from './conflict.js';
import { dayMillis, type RecordData } from './records.js';

type Reminder = RecordData['reminders'];
type Completion = RecordData['reminderCompletions'];

function nextSeriesRevision(old: number | undefined, changed: boolean) {
  const revision = (old ?? 0) + Number(changed);
  requireDomain(Number.isSafeInteger(revision), 'series_revision_out_of_range');
  return revision;
}

export async function putEvent(
  context: MutationContext,
  id: string,
  data: RecordData['events'],
) {
  const base = localEpochDay(data.startsAtMillis, data.zoneId);
  requireDomain(data.endsAtMillis > data.startsAtMillis &&
    (context.initializing || Math.floor((data.endsAtMillis - data.startsAtMillis) / dayMillis) <= 3660),
  'invalid_event_time');
  validateRecurrence(data.recurrence, base, context.initializing);
  if (!context.initializing) {
    const [old] = await context.tx.select().from(events).where(context.row(events, id));
    const changed = !!old && (old.startsAtMillis !== data.startsAtMillis ||
      old.endsAtMillis !== data.endsAtMillis || old.allDay !== data.allDay ||
      old.zoneId !== data.zoneId || !sameRecurrence(old.recurrence, data.recurrence));
    requireDomain(data.revision === nextSeriesRevision(old?.revision, changed),
      'invalid_series_revision');
  }
  await context.tx.insert(events).values({ userId: context.userId, id, ...data })
    .onConflictDoUpdate({ target: [events.userId, events.id], set: data });
  return context.publish('events', id, data);
}

export async function deleteEvent(context: MutationContext, id: string) {
  await context.tx.delete(events).where(context.row(events, id));
  return context.publish('events', id, null);
}

function reminderBase(data: Reminder) {
  if (data.dueAtMillis === null) {
    localEpochDay(0, data.zoneId);
    return null;
  }
  return localEpochDay(data.dueAtMillis, data.zoneId);
}

const completionKey = (data: Completion) =>
  `${Buffer.from(data.reminderId).toString('base64url')}.${data.revision}.${data.occurrenceEpochDay}`;

async function findReminder(context: MutationContext, id: string) {
  const [row] = await context.tx.select().from(reminders).where(context.row(reminders, id));
  if (!row) return undefined;
  const { userId: _userId, id: _id, ...data } = row;
  return data;
}

async function saveReminder(context: MutationContext, id: string, data: Reminder) {
  await context.tx.insert(reminders).values({ userId: context.userId, id, ...data })
    .onConflictDoUpdate({ target: [reminders.userId, reminders.id], set: data });
  return context.publish('reminders', id, data);
}

async function addCompletion(context: MutationContext, id: string, data: Completion) {
  await context.tx.insert(reminderCompletions).values({ userId: context.userId, id, ...data });
  return context.publish('reminderCompletions', id, data);
}

function legacyOccurrence(data: Reminder) {
  if (data.completedAtMillis === null || data.dueAtMillis === null ||
      data.recurrence.frequency === null) return undefined;
  const base = reminderBase(data)!;
  return calendarOnOrAfter(data.recurrence, base, base);
}

export async function putReminder(context: MutationContext, id: string, data: Reminder) {
  validateRecurrence(data.recurrence, reminderBase(data), context.initializing);
  if (context.initializing) return saveReminder(context, id, data);

  const old = await findReminder(context, id);
  const changed = !!old && (old.dueAtMillis !== data.dueAtMillis || old.zoneId !== data.zoneId ||
    old.dateOnly !== data.dateOnly || !sameRecurrence(old.recurrence, data.recurrence));
  requireDomain(data.revision === nextSeriesRevision(old?.revision, changed),
    'invalid_series_revision');

  if (data.recurrence.frequency !== null) {
    requireDomain(data.completedAtMillis === null ||
      (!changed && old?.completedAtMillis === data.completedAtMillis), 'use_reminder_completion');
  }
  if (old && changed && old.completedAtMillis !== null) {
    const occurrenceEpochDay = legacyOccurrence(old);
    if (occurrenceEpochDay !== undefined) {
      const completion = {
        reminderId: id, revision: old.revision, occurrenceEpochDay,
        completedAtMillis: old.completedAtMillis,
      };
      const key = completionKey(completion);
      if (!await context.current('reminderCompletions', key)) {
        await addCompletion(context, key, completion);
      }
    }
  }
  return saveReminder(context, id, data);
}

export async function putCompletion(context: MutationContext, id: string, data: Completion) {
  requireDomain(id === completionKey(data), 'invalid_completion_identity');
  const reminder = await findReminder(context, data.reminderId);
  requireDomain(reminder, 'reference_unavailable');
  requireDomain(context.initializing ? data.revision <= reminder.revision :
    data.revision === reminder.revision, 'invalid_series_revision');
  if (data.revision === reminder.revision) {
    const base = reminderBase(reminder);
    requireDomain(base !== null && reminder.recurrence.frequency !== null &&
      calendarOnOrAfter(reminder.recurrence, base, data.occurrenceEpochDay) === data.occurrenceEpochDay,
    'invalid_reminder_occurrence');
  }
  const [old] = await context.tx.select({ id: reminderCompletions.id }).from(reminderCompletions)
    .where(context.row(reminderCompletions, id));
  requireDomain(!old, 'completion_already_recorded');
  return addCompletion(context, id, data);
}

export async function deleteCompletion(context: MutationContext, id: string) {
  const [completion] = await context.tx.select().from(reminderCompletions)
    .where(context.row(reminderCompletions, id));
  const reminder = await findReminder(context, completion.reminderId);
  requireDomain(reminder?.revision === completion.revision, 'invalid_series_revision');
  await context.tx.delete(reminderCompletions).where(context.row(reminderCompletions, id));
  if (legacyOccurrence(reminder) === completion.occurrenceEpochDay) {
    await saveReminder(context, completion.reminderId, { ...reminder, completedAtMillis: null });
  }
  return context.publish('reminderCompletions', id, null);
}

export async function deleteReminder(context: MutationContext, id: string) {
  const children = await context.tx.delete(reminderCompletions).where(and(
    context.owned(reminderCompletions), eq(reminderCompletions.reminderId, id),
  )).returning({ id: reminderCompletions.id });
  await context.publishTombstones('reminderCompletions', children.map((row) => row.id));
  await context.tx.delete(reminders).where(context.row(reminders, id));
  return context.publish('reminders', id, null);
}
