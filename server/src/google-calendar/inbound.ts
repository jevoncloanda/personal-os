import { createHash } from 'node:crypto';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { events, reminders, syncRecords, syncState } from '../db/sync-schema.js';
import { sameRecurrence } from '../sync/calendar.js';
import { MutationContext } from '../sync/changes.js';
import { dayMillis } from '../sync/records.js';
import { deleteEvent, deleteReminder, putEvent, putReminder } from '../sync/schedule.js';
import { GoogleApiError, type GoogleEvent, type GoogleEvents } from './google.js';
import { googleEventToPoros, type ScheduleKind } from './mapper.js';

export function missingGoogleEvent(error: unknown) {
  return error instanceof GoogleApiError && (error.status === 404 || error.status === 410);
}

export function googleUpdated(event: GoogleEvent) {
  const time = Date.parse(event.updated ?? '');
  return Number.isFinite(time) ? new Date(time) : null;
}

type Version = Pick<typeof syncRecords.$inferSelect, 'googleEtag' | 'updatedAt'>;

export function inboundDecision(existing: Version | undefined, event: GoogleEvent) {
  if (event.etag && existing?.googleEtag === event.etag) return 'echo';
  if (event.status === 'cancelled') return 'delete';
  const remote = googleUpdated(event);
  if (existing?.updatedAt && remote && existing.updatedAt > remote) return 'local';
  return 'write';
}

const importedId = (googleId: string) =>
  'google:' + createHash('sha256').update(googleId).digest('hex');

const ownerRecords = (userId: string) => and(eq(syncRecords.userId, userId),
  or(eq(syncRecords.kind, 'events'), eq(syncRecords.kind, 'reminders')));

export async function applyGoogleEvent(db: Database, userId: string, event: GoogleEvent) {
  if (!event.id || event.recurringEventId) return;
  await db.transaction(async (tx) => {
    await tx.insert(syncState).values({ userId }).onConflictDoNothing();
    const [state] = await tx.select().from(syncState).where(eq(syncState.userId, userId)).for('update');
    if (state.initializationId && !state.initializationComplete) {
      throw new Error('Poros dataset initialization is still in progress');
    }
    const context = new MutationContext(tx, userId, false, state.cursor, true);
    const property = event.extendedProperties?.private;
    const requestedKind = property?.poros_kind === 'reminders' ? 'reminders' : 'events';
    const requestedId = property?.poros_id;
    let [existing] = await tx.select().from(syncRecords).where(and(
      ownerRecords(userId), eq(syncRecords.googleEventId, event.id),
    ));
    if (!existing && requestedId && requestedId.length <= 200 && !requestedId.includes('\0')) {
      const insertId = googleInsertUuid(event.id);
      [existing] = await tx.select().from(syncRecords).where(and(
        eq(syncRecords.userId, userId), eq(syncRecords.kind, requestedKind),
        eq(syncRecords.recordId, requestedId), isNull(syncRecords.googleEventId),
        or(isNull(syncRecords.googleInsertId), insertId ? eq(syncRecords.googleInsertId, insertId) : undefined),
      ));
    }
    const id = existing?.recordId ?? importedId(event.id);
    const kind: ScheduleKind = existing?.kind === 'reminders' ? 'reminders' : 'events';
    const record = and(eq(syncRecords.userId, userId), eq(syncRecords.kind, kind),
      eq(syncRecords.recordId, id));
    const decision = inboundDecision(existing, event);
    if (decision === 'echo') return;
    const metadata = { googleEventId: event.id, googleEtag: event.etag ?? null,
      googleUpdatedAt: googleUpdated(event) };
    if (decision === 'local') {
      await tx.update(syncRecords).set(metadata).where(record);
      return;
    }
    if (decision === 'delete') {
      if (!existing) return;
      if (!existing.deleted) {
        if (kind === 'reminders') await deleteReminder(context, id);
        else await deleteEvent(context, id);
      }
    } else if (kind === 'reminders') {
      const [old] = await tx.select().from(reminders).where(context.row(reminders, id));
      const mapped = googleEventToPoros(event, old?.zoneId);
      if (!mapped) return;
      const changed = Boolean(old && (old.dueAtMillis !== mapped.startsAtMillis ||
        old.zoneId !== mapped.zoneId || old.dateOnly !== mapped.allDay ||
        !sameRecurrence(old.recurrence, mapped.recurrence)));
      await putReminder(context, id, {
        title: mapped.title, notes: mapped.notes, zoneId: mapped.zoneId,
        dueAtMillis: mapped.startsAtMillis, dateOnly: mapped.allDay,
        recurrence: mapped.recurrence, revision: (old?.revision ?? 0) + Number(changed),
        completedAtMillis: changed && mapped.recurrence.frequency ? null : old?.completedAtMillis ?? null,
      });
    } else {
      const [old] = await tx.select().from(events).where(context.row(events, id));
      const mapped = googleEventToPoros(event, old?.zoneId);
      if (!mapped) return;
      const changed = Boolean(old && (old.startsAtMillis !== mapped.startsAtMillis ||
        old.endsAtMillis !== mapped.endsAtMillis || old.zoneId !== mapped.zoneId ||
        old.allDay !== mapped.allDay || !sameRecurrence(old.recurrence, mapped.recurrence)));
      await putEvent(context, id, { ...mapped, revision: (old?.revision ?? 0) + Number(changed) });
    }
    await tx.update(syncRecords).set({
      ...metadata, googlePending: false, ...(metadata.googleUpdatedAt && { updatedAt: metadata.googleUpdatedAt }),
    }).where(record);
    if (context.changes.length) {
      await context.flush();
      await tx.update(syncState).set({ cursor: context.cursor }).where(eq(syncState.userId, userId));
    }
  });
}

export const googleInsertId = (uuid: string) => uuid.replaceAll('-', '');

function googleInsertUuid(id: string) {
  const match = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(id);
  return match?.slice(1).join('-');
}

export async function pullGoogleEvents(
  api: GoogleEvents,
  syncToken: string | null,
  reset: () => Promise<void>,
  apply: (event: GoogleEvent) => Promise<void>,
  reconcile: (seen: Set<string>) => Promise<void>,
  now = Date.now(),
  previouslySynced = false,
) {
  const full = new URLSearchParams({
    singleEvents: 'false', showDeleted: 'false', timeMin: new Date(now - 30 * dayMillis).toISOString(),
  });

  async function pages(query: URLSearchParams, seen?: Set<string>) {
    while (true) {
      const page = await api.list(query);
      for (const event of page.items ?? []) {
        seen?.add(event.id);
        await apply(event);
      }
      if (!page.nextPageToken) {
        if (!page.nextSyncToken) throw new Error('Google Calendar did not return a sync token');
        return page.nextSyncToken;
      }
      query.set('pageToken', page.nextPageToken);
    }
  }

  if (syncToken) {
    try {
      return await pages(new URLSearchParams({ singleEvents: 'false', showDeleted: 'true', syncToken }));
    } catch (error) {
      if (!(error instanceof GoogleApiError) || error.status !== 410) throw error;
      await reset();
      previouslySynced = true;
    }
  }
  const seen = previouslySynced ? new Set<string>() : undefined;
  const next = await pages(full, seen);
  if (seen) await reconcile(seen);
  return next;
}

export async function reconcileGoogleEvents(
  db: Database, userId: string, api: GoogleEvents, seen: Set<string>, signal: AbortSignal,
) {
  const linked = await db.select({ id: syncRecords.googleEventId }).from(syncRecords).where(and(
    ownerRecords(userId), eq(syncRecords.deleted, false), eq(syncRecords.googlePending, false),
    isNotNull(syncRecords.googleEventId),
  ));
  for (const { id } of linked) {
    if (!id || seen.has(id)) continue;
    signal.throwIfAborted();
    let event: GoogleEvent;
    try {
      event = await api.get(id);
    } catch (error) {
      if (!missingGoogleEvent(error)) throw error;
      event = { id, status: 'cancelled' };
    }
    await applyGoogleEvent(db, userId, event);
  }
}
