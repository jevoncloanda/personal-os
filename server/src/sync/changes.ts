import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { DatabaseTransaction } from '../db/client.js';
import { googleCalendarConnections } from '../db/schema.js';
import { syncChanges, syncRecords } from '../db/sync-schema.js';
import { SyncConflict } from './conflict.js';
import type { RecordData, RecordKind } from './records.js';

type PendingChange = Omit<typeof syncChanges.$inferInsert, 'commitCursor'>;
export type OwnedTable = { userId: AnyPgColumn; id: AnyPgColumn };

export class MutationContext {
  readonly changes: PendingChange[] = [];
  ledgerChanged = false;

  constructor(
    readonly tx: DatabaseTransaction,
    readonly userId: string,
    readonly initializing: boolean,
    public cursor: bigint,
    readonly skipGooglePush = false,
  ) {}

  owned(table: { userId: AnyPgColumn }) {
    return eq(table.userId, this.userId);
  }

  row(table: OwnedTable, id: string) {
    return and(this.owned(table), eq(table.id, id));
  }

  async current(kind: RecordKind, recordId: string) {
    const [record] = await this.tx.select({
      revision: syncRecords.revision,
      deleted: syncRecords.deleted,
    }).from(syncRecords).where(and(
      this.owned(syncRecords), eq(syncRecords.kind, kind), eq(syncRecords.recordId, recordId),
    ));
    return record;
  }

  async expect(
    kind: RecordKind,
    recordId: string,
    expected: string | null,
    allowDeleted = false,
  ) {
    const record = await this.current(kind, recordId);
    const revision = record?.revision.toString() ?? null;
    if (expected !== revision || (record?.deleted && !allowDeleted)) {
      throw new SyncConflict('revision_conflict', {
        kind, recordId, revision, deleted: record?.deleted ?? false,
      });
    }
  }

  async publish<K extends RecordKind>(kind: K, recordId: string, data: RecordData[K] | null) {
    const deleted = data === null;
    const now = new Date();
    const googlePending = !this.skipGooglePush && (kind === 'events' || kind === 'reminders')
      ? sql<boolean>`exists (select 1 from ${googleCalendarConnections}
          where ${googleCalendarConnections.userId} = ${this.userId})`
      : false;
    const change = { deleted, updatedAt: now, deletedAt: deleted ? now : null, googlePending };
    const [record] = await this.tx.insert(syncRecords).values({
      userId: this.userId, kind, recordId, revision: 1n, ...change,
    }).onConflictDoUpdate({
      target: [syncRecords.userId, syncRecords.kind, syncRecords.recordId],
      set: { revision: sql`${syncRecords.revision} + 1`, ...change },
    }).returning({ revision: syncRecords.revision });

    this.cursor += 1n;
    this.changes.push({
      userId: this.userId, kind, recordId, revision: record.revision, data, cursor: this.cursor,
    });
    return record.revision.toString();
  }

  async publishTombstones(kind: RecordKind, recordIds: string[]) {
    recordIds.sort();
    for (let offset = 0; offset < recordIds.length; offset += 1000) {
      const ids = recordIds.slice(offset, offset + 1000);
      const rows = await this.tx.update(syncRecords).set({
        revision: sql`${syncRecords.revision} + 1`, deleted: true,
      }).where(and(
        this.owned(syncRecords), eq(syncRecords.kind, kind),
        inArray(syncRecords.recordId, ids), eq(syncRecords.deleted, false),
      )).returning({ id: syncRecords.recordId, revision: syncRecords.revision });
      if (rows.length !== ids.length) throw new Error('Missing record version for cascade');
      const revisions = new Map(rows.map(({ id, revision }) => [id, revision]));
      for (const recordId of ids) {
        this.cursor += 1n;
        this.changes.push({
          userId: this.userId, kind, recordId, revision: revisions.get(recordId)!,
          data: null, cursor: this.cursor,
        });
      }
    }
  }

  async flush() {
    for (let offset = 0; offset < this.changes.length; offset += 100) {
      const chunk = this.changes.slice(offset, offset + 100);
      await this.tx.insert(syncChanges).values(chunk.map((change) => ({
        ...change, commitCursor: this.cursor,
      })));
    }
  }
}
