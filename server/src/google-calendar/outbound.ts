import { randomUUID } from 'node:crypto';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { events, reminders, syncRecords, syncState } from '../db/sync-schema.js';
import { GoogleApiError, type GoogleEvent, type GoogleEvents } from './google.js';
import { applyGoogleEvent, googleInsertId, googleUpdated, missingGoogleEvent } from './inbound.js';
import { porosToGoogleEvent } from './mapper.js';

export const pendingSchedules = (userId: string) => and(
  eq(syncRecords.userId, userId), eq(syncRecords.googlePending, true),
  or(eq(syncRecords.kind, 'events'), eq(syncRecords.kind, 'reminders')),
);

type RecordVersion = typeof syncRecords.$inferSelect;
const identity = ({ userId, kind, recordId }: RecordVersion) => and(
  eq(syncRecords.userId, userId), eq(syncRecords.kind, kind), eq(syncRecords.recordId, recordId),
);

async function prepare(db: Database, version: RecordVersion) {
  return db.transaction(async (tx) => {
    // Read the record version and its schedule under the same lock Android uses.
    const [state] = await tx.select().from(syncState)
      .where(eq(syncState.userId, version.userId)).for('update');
    if (state?.initializationId && !state.initializationComplete) return;
    const [row] = await tx.select().from(syncRecords).where(and(
      identity(version), eq(syncRecords.googlePending, true),
    ));
    if (!row) return;
    let event: Partial<GoogleEvent> | null = null;
    if (!row.deleted) {
      if (row.kind === 'events') {
        const [data] = await tx.select().from(events).where(and(
          eq(events.userId, row.userId), eq(events.id, row.recordId),
        ));
        event = porosToGoogleEvent(row.recordId, { kind: 'events', data });
      } else {
        const [data] = await tx.select().from(reminders).where(and(
          eq(reminders.userId, row.userId), eq(reminders.id, row.recordId),
        ));
        event = porosToGoogleEvent(row.recordId, { kind: 'reminders', data });
      }
    }
    // Persist before the first POST so a timeout or process restart retries the same Google ID.
    if (!row.googleEventId && !row.googleInsertId && event) {
      row.googleInsertId = randomUUID();
      await tx.update(syncRecords).set({ googleInsertId: row.googleInsertId }).where(identity(row));
    }
    return { row, event };
  });
}

async function insertEvent(api: GoogleEvents, uuid: string, event: Partial<GoogleEvent>) {
  const id = googleInsertId(uuid);
  try {
    return await api.insert({ ...event, id });
  } catch (error) {
    if (!(error instanceof GoogleApiError) || error.status !== 409) throw error;
    const existing = await api.get(id);
    if (existing.status === 'cancelled' ||
        existing.extendedProperties?.private?.poros_id !== event.extendedProperties?.private?.poros_id ||
        existing.extendedProperties?.private?.poros_kind !== event.extendedProperties?.private?.poros_kind) {
      throw error;
    }
    return api.patch(id, event, existing.etag);
  }
}

async function pushSchedule(db: Database, api: GoogleEvents, version: RecordVersion, retryConflict = true) {
  const prepared = await prepare(db, version);
  if (!prepared) return;
  const { row, event } = prepared;
  const filter = identity(row);
  let remote: GoogleEvent | undefined;
  const possibleId = row.googleEventId ?? (row.googleInsertId && googleInsertId(row.googleInsertId));
  let targetId = possibleId;
  try {
    if (!event) {
      if (possibleId) {
        try {
          await api.delete(possibleId, row.googleEtag ?? undefined);
        } catch (error) {
          if (!missingGoogleEvent(error)) throw error;
        }
      }
    } else if (row.googleEventId) {
      try {
        remote = await api.patch(row.googleEventId, event, row.googleEtag ?? undefined);
      } catch (error) {
        if (!missingGoogleEvent(error)) throw error;
        const replacement = randomUUID();
        targetId = googleInsertId(replacement);
        await db.update(syncRecords).set({
          googleEventId: null, googleEtag: null, googleUpdatedAt: null, googleInsertId: replacement,
        }).where(filter);
        remote = await insertEvent(api, replacement, event);
      }
    } else {
      remote = await insertEvent(api, row.googleInsertId!, event);
    }
  } catch (error) {
    if (retryConflict && targetId && error instanceof GoogleApiError && error.status === 412) {
      const latest = await api.get(targetId);
      await applyGoogleEvent(db, row.userId, latest);
      return pushSchedule(db, api, version, false);
    }
    throw error;
  }
  if (event && (!remote?.id || !remote.etag)) {
    throw new Error('Google Calendar did not return the saved event version');
  }
  await db.update(syncRecords).set({
    googleEventId: remote?.id ?? (row.deleted ? possibleId : null),
    googleEtag: remote?.etag ?? null,
    googleUpdatedAt: remote ? googleUpdated(remote) : null,
    ...(!event && { googleInsertId: null }),
    googlePending: sql`${syncRecords.revision} <> ${row.revision}`,
  }).where(filter);
}

export async function pushGoogleSchedules(
  db: Database, userId: string, api: GoogleEvents, signal: AbortSignal,
) {
  const pending = await db.select().from(syncRecords).where(pendingSchedules(userId))
    .orderBy(asc(syncRecords.updatedAt));
  let failure: Error | undefined;
  for (const row of pending) {
    signal.throwIfAborted();
    try {
      await pushSchedule(db, api, row);
    } catch (error) {
      failure ??= error instanceof Error ? error : new Error('Google Calendar event push failed');
      if (error instanceof GoogleApiError && [401, 429].includes(error.status)) throw error;
    }
  }
  if (failure) throw failure;
}
