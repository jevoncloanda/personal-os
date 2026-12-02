import { Type, type Static, type TSchema } from 'typebox';
import { uuidPattern } from '../auth/tokens.js';
import {
  completionId, entry, payment, recordId, recordKinds, recordSchemas, type RecordKind,
} from './records.js';

const uuid = Type.String({ pattern: uuidPattern });
export const counter = Type.String({ pattern: '^(0|[1-9][0-9]{0,18})$' });
const revision = Type.String({ pattern: '^[1-9][0-9]{0,18}$' });
const expected = Type.Union([revision, Type.Null()]);
const closed = { additionalProperties: false };
const base = { operationId: uuid, id: recordId };

const put = <K extends RecordKind, T extends TSchema>(
  kind: K,
  data: T,
  id = recordId,
) => Type.Object({
  ...base,
  id,
  kind: Type.Literal(kind),
  action: Type.Literal('put'),
  expectedRevision: expected,
  data,
}, closed);

const deleteOperation = Type.Union([
  Type.Object({
    ...base,
    kind: Type.Enum(['entries', 'budgets', 'events', 'reminders', 'libraryItems']),
    action: Type.Literal('delete'),
    expectedRevision: revision,
  }, closed),
  Type.Object({
    ...base,
    id: completionId,
    kind: Type.Literal('reminderCompletions'),
    action: Type.Literal('delete'),
    expectedRevision: revision,
  }, closed),
]);

const paymentBase = { ...base, kind: Type.Literal('subscriptionPayments') };
const operation = Type.Union([
  put('accounts', recordSchemas.accounts),
  put('categories', recordSchemas.categories),
  put('entries', recordSchemas.entries),
  put('budgets', recordSchemas.budgets),
  put('subscriptions', recordSchemas.subscriptions),
  put('events', recordSchemas.events),
  put('reminders', recordSchemas.reminders),
  put('reminderCompletions', recordSchemas.reminderCompletions, completionId),
  put('libraryItems', recordSchemas.libraryItems),
  deleteOperation,
  Type.Object({
    ...paymentBase,
    action: Type.Literal('import'),
    data: payment,
  }, closed),
  Type.Object({
    ...paymentBase,
    action: Type.Literal('record'),
    data: payment,
    expense: entry,
    expectedSubscriptionRevision: revision,
  }, closed),
  Type.Object({
    ...paymentBase,
    action: Type.Literal('correct'),
    expense: entry,
    expectedRevision: revision,
    expectedEntryRevision: revision,
  }, closed),
  Type.Object({
    ...paymentBase,
    action: Type.Literal('undo'),
    expectedRevision: revision,
    expectedEntryRevision: revision,
    expectedSubscriptionRevision: revision,
  }, closed),
]);

export const pushBody = Type.Object({
  operations: Type.Array(operation, { maxItems: 20 }),
  initialization: Type.Optional(Type.Object({ id: uuid, complete: Type.Boolean() }, closed)),
}, closed);
export type PushBody = Static<typeof pushBody>;
export type Operation = Static<typeof operation>;
export type PaymentOperation = Extract<Operation, { kind: 'subscriptionPayments' }>;

export const pushResponse = Type.Object({
  cursor: counter,
  results: Type.Array(Type.Object({ operationId: uuid, revision, cursor: counter })),
});

const change = Type.Object({
  cursor: counter,
  commitCursor: counter,
  revision,
  kind: Type.Enum(recordKinds),
  recordId: Type.Union([recordId, completionId]),
  data: Type.Union([
    recordSchemas.accounts,
    recordSchemas.categories,
    recordSchemas.entries,
    recordSchemas.budgets,
    recordSchemas.subscriptions,
    recordSchemas.subscriptionPayments,
    recordSchemas.events,
    recordSchemas.reminders,
    recordSchemas.reminderCompletions,
    recordSchemas.libraryItems,
    Type.Null(),
  ]),
});

export const pullQuery = Type.Object({
  after: Type.Optional(counter),
  through: Type.Optional(counter),
  limit: Type.Optional(Type.String({ pattern: '^([1-9][0-9]?|100)$' })),
}, closed);
export type PullQuery = Static<typeof pullQuery>;
export const pullResponse = Type.Object({
  cursor: counter,
  through: counter,
  more: Type.Boolean(),
  changes: Type.Array(change),
});
