import { api, unauthorized, type Session } from './client';

export interface RecordTypes {
  accounts: {
    name: string; currencyCode: string; openingBalanceMinor: string; archived: boolean;
    type: 'CASH' | 'BANK' | 'E_WALLET' | 'INVESTMENT' | 'OTHER'; notes: string;
  };
  categories: { name: string; kind: 'EXPENSE' | 'INCOME' | null; archived: boolean };
  entries: {
    kind: 'EXPENSE' | 'INCOME' | 'TRANSFER'; amountMinor: string; currencyCode: string;
    occurredOnEpochDay: number; fromAccountId: string | null; toAccountId: string | null;
    categoryId: string | null; note: string; minuteOfDay: number;
  };
  budgets: {
    name: string; currencyCode: string; limitMinor: string; startEpochDay: number;
    endExclusiveEpochDay: number; categoryId: string | null;
  };
  subscriptions: {
    name: string; amountMinor: string; currencyCode: string; nextDueEpochDay: number;
    active: boolean; recurrence: Recurrence; description: string; notes: string;
    accountId: string | null; categoryId: string | null;
  };
  subscriptionPayments: { subscriptionId: string; dueEpochDay: number; entryId: string };
  events: {
    title: string; startsAtMillis: number; endsAtMillis: number; zoneId: string;
    allDay: boolean; location: string; recurrence: Recurrence; notes: string; revision: number;
  };
  reminders: {
    title: string; dueAtMillis: number | null; completedAtMillis: number | null;
    recurrence: Recurrence; notes: string; zoneId: string; dateOnly: boolean; revision: number;
  };
  reminderCompletions: {
    reminderId: string; revision: number; occurrenceEpochDay: number; completedAtMillis: number;
  };
  libraryItems: {
    title: string; kind: 'MOVIE' | 'SERIES' | 'GAME' | 'BOOK';
    status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'DROPPED' | 'ON_HOLD';
    progress: number; total: number | null; updatedAtMillis: number; subtitle: string;
    description: string; releaseYear: number | null; rating: number | null; notes: string;
    addedAtMillis: number; startedEpochDay: number | null; completedEpochDay: number | null;
    favorite: boolean; provider: 'openlibrary' | null; providerId: string | null;
    season: number | null; episode: number | null; totalSeasons: number | null;
    platform: '' | 'PC' | 'PlayStation' | 'Xbox' | 'Nintendo' | 'Other';
    hoursPlayedMinutes: number | null; completionPercent: number | null; author: string; isbn: string;
  };
}

export interface Recurrence {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | null;
  interval: number;
  anchorEpochDay: number;
  untilEpochDay: number | null;
}

type Kind = keyof RecordTypes;
export interface SyncedRecord<K extends Kind> {
  id: string;
  kind: K;
  revision: string;
  data: RecordTypes[K];
}

type Change = {
  cursor: string;
  commitCursor: string;
  kind: Kind;
  recordId: string;
  revision: string;
  data: RecordTypes[Kind] | null;
};

export type Operation = {
  [K in Kind]: {
    kind: K; id: string; action: 'put'; data: RecordTypes[K]; expectedRevision: string | null;
  };
}[Kind] | {
  kind: 'entries' | 'budgets' | 'events' | 'reminders' | 'libraryItems' | 'reminderCompletions';
  id: string; action: 'delete'; expectedRevision: string;
} | {
  kind: 'subscriptionPayments'; id: string; action: 'record';
  data: RecordTypes['subscriptionPayments']; expense: RecordTypes['entries'];
  expectedSubscriptionRevision: string;
} | {
  kind: 'subscriptionPayments'; id: string; action: 'undo';
  expectedRevision: string; expectedEntryRevision: string; expectedSubscriptionRevision: string;
} | {
  kind: 'subscriptionPayments'; id: string; action: 'correct';
  expectedRevision: string; expectedEntryRevision: string; expense: RecordTypes['entries'];
};

export type PendingBatch = (Operation & { operationId: string })[];

export interface Snapshot {
  cursor: string;
  records: ReadonlyMap<string, Change>;
}

export const emptySnapshot: Snapshot = { cursor: '0', records: new Map() };

function recordKey(kind: Kind, id: string) {
  return `${kind}:${id}`;
}

export function recordsOf<K extends Kind>(snapshot: Snapshot, kind: K): SyncedRecord<K>[] {
  return Array.from(snapshot.records.values()).flatMap((record) => (
    record.kind === kind && record.data !== null
      ? [{ id: record.recordId, kind, revision: record.revision, data: record.data as RecordTypes[K] }]
      : []
  ));
}

export function recordRevision(snapshot: Snapshot, kind: Kind, id: string) {
  return snapshot.records.get(recordKey(kind, id))?.revision ?? null;
}

export type Revalidate = (expected?: string, clear?: boolean) => Promise<Session | null>;

export async function withSession<T>(
  sessionId: string,
  revalidate: Revalidate,
  run: () => Promise<T>,
) {
  try {
    return await run();
  } catch (error) {
    if (!unauthorized(error)) throw error;
    const next = await revalidate(sessionId);
    if (next?.deviceId !== sessionId) throw error;
    return await run();
  }
}

export async function pullSnapshot(
  snapshot: Snapshot,
  sessionId: string,
  revalidate: Revalidate,
  signal: AbortSignal,
): Promise<Snapshot> {
  const changes = new Map(snapshot.records);
  let cursor = snapshot.cursor;
  let through: string | undefined;

  // Stage the complete window privately. A page can split a PostgreSQL commit.
  for (;;) {
    const query = new URLSearchParams({ after: cursor, limit: '100' });
    if (through !== undefined) query.set('through', through);
    const page = await withSession(sessionId, revalidate, () => api<{
      cursor: string; through: string; more: boolean; changes: Change[];
    }>(`/sync/pull?${query}`, { sessionId, signal }));
    for (const change of page.changes) changes.set(recordKey(change.kind, change.recordId), change);
    if (!page.more) return { cursor: page.cursor, records: changes };
    if (cursor === page.cursor) throw new Error('Sync cursor did not advance');
    cursor = page.cursor;
    through = page.through;
  }
}
