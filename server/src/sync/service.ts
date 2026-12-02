import { createHash } from 'node:crypto';
import { and, asc, count, eq, gt, lte } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { syncChanges, syncReceipts, syncRecords, syncState, type RecordedOutcome } from '../db/sync-schema.js';
import { MutationContext } from './changes.js';
import { requireDomain, SyncConflict } from './conflict.js';
import type { Operation, PullQuery, PushBody } from './contract.js';
import { checkLedger } from './money.js';
import { mutate } from './mutations.js';

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const fields = Object.entries(value).sort(([first], [second]) => first < second ? -1 : 1);
    return '{' + fields.map(([key, data]) => JSON.stringify(key) + ':' + canonicalJson(data))
      .join(',') + '}';
  }
  if (typeof value === 'string') {
    requireDomain(value.isWellFormed() && !value.includes('\0') && value.length <= 8192,
      'invalid_record_text');
  }
  return JSON.stringify(value);
}

function fingerprint(operation: Operation, initializationId?: string) {
  const idLimit = operation.kind === 'reminderCompletions' ? 1100 : 200;
  requireDomain(operation.id.length <= idLimit, 'invalid_record_text');
  return createHash('sha256')
    .update(canonicalJson([initializationId ?? null, operation]))
    .digest('hex');
}

function operationError(error: unknown, operationId: string) {
  if (error instanceof SyncConflict) {
    return new SyncConflict(error.code, { ...error.details, operationId });
  }
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    if (cause.code === '23505') return new SyncConflict('duplicate_domain_identity', { operationId });
    if (cause.code === '23503') return new SyncConflict('reference_unavailable', { operationId });
  }
  return error;
}

export async function push(
  db: Database,
  principal: { userId: string; sessionId: string },
  body: PushBody,
) {
  const { userId, sessionId } = principal;
  const { initialization, operations } = body;
  requireDomain(operations.length > 0 || initialization?.complete, 'empty_batch');
  const fingerprints = operations.map((operation) => {
    try {
      return fingerprint(operation, initialization?.id);
    } catch (error) {
      throw operationError(error, operation.operationId);
    }
  });

  return db.transaction(async (tx) => {
    await tx.insert(syncState).values({ userId }).onConflictDoNothing();
    const [state] = await tx.select().from(syncState).where(eq(syncState.userId, userId))
      .for('update');

    if (state.initializationId !== null && !state.initializationComplete) {
      requireDomain(state.initializationId === initialization?.id, 'initialization_in_progress');
    } else if (initialization) {
      requireDomain(state.initializationId === initialization.id ||
        (state.initializationId === null && state.cursor === 0n), 'reconciliation_required');
    }

    const importing = initialization !== undefined && !state.initializationComplete;
    const context = new MutationContext(tx, userId, importing, state.cursor);
    const results: RecordedOutcome[] = [];
    for (const [index, operation] of operations.entries()) {
      const digest = fingerprints[index];
      try {
        const [receipt] = await tx.select({
          fingerprint: syncReceipts.fingerprint, outcome: syncReceipts.outcome,
        }).from(syncReceipts).where(and(
          eq(syncReceipts.userId, userId), eq(syncReceipts.operationId, operation.operationId),
        ));
        if (receipt) {
          requireDomain(receipt.fingerprint === digest, 'operation_id_reused');
          results.push(receipt.outcome);
          continue;
        }
        if (initialization) {
          requireDomain(importing, 'initialization_already_complete');
          requireDomain(operation.action === 'import' ||
            (operation.action === 'put' && operation.expectedRevision === null),
          'initialization_requires_new_records');
        }
        const revision = await mutate(context, operation);
        const outcome = { operationId: operation.operationId, revision, cursor: context.cursor.toString() };
        await tx.insert(syncReceipts).values({
          userId, operationId: operation.operationId, deviceId: sessionId, fingerprint: digest, outcome,
        });
        results.push(outcome);
      } catch (error) {
        throw operationError(error, operation.operationId);
      }
    }
    if (context.ledgerChanged) await checkLedger(context);
    await context.flush();
    if (context.changes.length > 0 || initialization) {
      await tx.update(syncState).set({
        cursor: context.cursor,
        initializationId: initialization?.id ?? state.initializationId,
        initializationComplete: state.initializationComplete || initialization?.complete === true,
      }).where(eq(syncState.userId, userId));
    }
    return { cursor: context.cursor.toString(), results };
  }, { isolationLevel: 'read committed' });
}

export async function summarize(db: Database, userId: string) {
  return db.transaction(async (tx) => {
    const [state] = await tx.select().from(syncState).where(eq(syncState.userId, userId));
    requireDomain(!state?.initializationId || state.initializationComplete, 'initialization_in_progress');
    const counts = await tx.select({ kind: syncRecords.kind, count: count() }).from(syncRecords)
      .where(and(eq(syncRecords.userId, userId), eq(syncRecords.deleted, false)))
      .groupBy(syncRecords.kind);
    return { cursor: (state?.cursor ?? 0n).toString(), counts };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export async function pull(db: Database, userId: string, query: PullQuery) {
  const after = BigInt(query.after ?? '0');
  const limit = Number(query.limit ?? '50');

  return db.transaction(async (tx) => {
    const [state] = await tx.select().from(syncState).where(eq(syncState.userId, userId));
    requireDomain(!state?.initializationId || state.initializationComplete,
      'initialization_in_progress');
    const latest = state?.cursor ?? 0n;
    const through = query.through === undefined ? latest : BigInt(query.through);
    requireDomain(after <= through && through <= latest, 'invalid_cursor');
    if (through !== 0n && through !== latest) {
      const [boundary] = await tx.select({ commitCursor: syncChanges.commitCursor })
        .from(syncChanges).where(and(eq(syncChanges.userId, userId), eq(syncChanges.cursor, through)));
      requireDomain(boundary?.commitCursor === through, 'invalid_cursor');
    }
    const rows = await tx.select({
      cursor: syncChanges.cursor,
      commitCursor: syncChanges.commitCursor,
      kind: syncChanges.kind,
      recordId: syncChanges.recordId,
      revision: syncChanges.revision,
      data: syncChanges.data,
    }).from(syncChanges).where(and(
      eq(syncChanges.userId, userId), gt(syncChanges.cursor, after), lte(syncChanges.cursor, through),
    )).orderBy(asc(syncChanges.cursor)).limit(limit + 1);
    const changes = rows.slice(0, limit).map((row) => ({
      ...row,
      cursor: row.cursor.toString(),
      commitCursor: row.commitCursor.toString(),
      revision: row.revision.toString(),
    }));
    return {
      cursor: changes.at(-1)?.cursor ?? after.toString(),
      through: through.toString(),
      more: rows.length > limit,
      changes,
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
