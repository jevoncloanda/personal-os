import { sql } from 'drizzle-orm';
import {
  bigint, boolean, char, check, foreignKey, index, integer, jsonb, pgEnum, pgTable,
  primaryKey, text, timestamp, unique, uniqueIndex, uuid, varchar, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { recordKinds, type RecordData, type Recurrence } from '../sync/records.js';
import { users } from './schema.js';

const kind = pgEnum('sync_record_kind', recordKinds);
export { kind as syncRecordKind };

const owner = () => uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' });
const id = (name = 'id') => varchar(name, { length: 200 });
const currency = () => char('currency_code', { length: 3 }).notNull();
const exact = (name: string) => bigint(name, { mode: 'bigint' });
const millis = (name: string) => bigint(name, { mode: 'number' });
const recurrence = () => jsonb('recurrence').$type<Recurrence>().notNull();
const zone = () => varchar('zone_id', { length: 100 }).notNull();
const key = (table: { userId: AnyPgColumn; id: AnyPgColumn }) =>
  primaryKey({ columns: [table.userId, table.id] });

export const accounts = pgTable('accounts', {
  userId: owner(),
  id: id().notNull(),
  name: text().notNull(),
  currencyCode: currency(),
  openingBalanceMinor: exact('opening_balance_minor').notNull(),
  archived: boolean().notNull(),
  type: varchar({ length: 10 }).$type<RecordData['accounts']['type']>().notNull(),
  notes: text().notNull(),
}, (t) => [
  key(t),
  check('accounts_budget_only_valid', sql`
    ${t.id} NOT LIKE 'poros:budget:%' OR (
      ${t.id} = 'poros:budget:' || ${t.currencyCode} AND
      ${t.notes} = 'Poros budget-only bookkeeping' AND
      NOT ${t.archived} AND ${t.openingBalanceMinor} = 0 AND ${t.type} = 'OTHER'
    )
  `),
]);

export const categories = pgTable('categories', {
  userId: owner(),
  id: id().notNull(),
  name: text().notNull(),
  kind: varchar({ length: 7 }).$type<NonNullable<RecordData['categories']['kind']>>(),
  archived: boolean().notNull(),
}, (t) => [key(t)]);

export const entries = pgTable('entries', {
  userId: owner(),
  id: id().notNull(),
  kind: varchar({ length: 8 }).$type<RecordData['entries']['kind']>().notNull(),
  amountMinor: exact('amount_minor').notNull(),
  currencyCode: currency(),
  occurredOnEpochDay: integer('occurred_on_epoch_day').notNull(),
  fromAccountId: id('from_account_id'),
  toAccountId: id('to_account_id'),
  categoryId: id('category_id'),
  note: text().notNull(),
  minuteOfDay: integer('minute_of_day').notNull(),
}, (t) => [
  key(t),
  foreignKey({ columns: [t.userId, t.fromAccountId], foreignColumns: [accounts.userId, accounts.id] }),
  foreignKey({ columns: [t.userId, t.toAccountId], foreignColumns: [accounts.userId, accounts.id] }),
  foreignKey({ columns: [t.userId, t.categoryId], foreignColumns: [categories.userId, categories.id] }),
  index('entries_owner_from_account_idx').on(t.userId, t.fromAccountId),
  index('entries_owner_to_account_idx').on(t.userId, t.toAccountId),
  index('entries_owner_category_idx').on(t.userId, t.categoryId),
  check('entries_valid_amount_time', sql`${t.amountMinor} > 0 AND ${t.minuteOfDay} BETWEEN 0 AND 1439`),
  check('entries_valid_accounts', sql`
    (${t.kind} = 'EXPENSE' AND ${t.fromAccountId} IS NOT NULL AND ${t.toAccountId} IS NULL) OR
    (${t.kind} = 'INCOME' AND ${t.fromAccountId} IS NULL AND ${t.toAccountId} IS NOT NULL) OR
    (${t.kind} = 'TRANSFER' AND ${t.fromAccountId} IS NOT NULL AND ${t.toAccountId} IS NOT NULL
      AND ${t.fromAccountId} <> ${t.toAccountId} AND ${t.categoryId} IS NULL)
  `),
]);

export const budgets = pgTable('budgets', {
  userId: owner(),
  id: id().notNull(),
  name: text().notNull(),
  currencyCode: currency(),
  limitMinor: exact('limit_minor').notNull(),
  startEpochDay: integer('start_epoch_day').notNull(),
  endExclusiveEpochDay: integer('end_exclusive_epoch_day').notNull(),
  categoryId: id('category_id'),
}, (t) => [
  key(t),
  foreignKey({ columns: [t.userId, t.categoryId], foreignColumns: [categories.userId, categories.id] }),
  index('budgets_owner_scope_start_idx').on(t.userId, t.currencyCode, t.categoryId, t.startEpochDay),
  check('budgets_valid_period', sql`${t.limitMinor} > 0 AND ${t.startEpochDay} < ${t.endExclusiveEpochDay}`),
]);

export const subscriptions = pgTable('subscriptions', {
  userId: owner(),
  id: id().notNull(),
  name: text().notNull(),
  amountMinor: exact('amount_minor').notNull(),
  currencyCode: currency(),
  nextDueEpochDay: integer('next_due_epoch_day').notNull(),
  active: boolean().notNull(),
  recurrence: recurrence(),
  description: text().notNull(),
  notes: text().notNull(),
  accountId: id('account_id'),
  categoryId: id('category_id'),
}, (t) => [
  key(t),
  foreignKey({ columns: [t.userId, t.accountId], foreignColumns: [accounts.userId, accounts.id] }),
  foreignKey({ columns: [t.userId, t.categoryId], foreignColumns: [categories.userId, categories.id] }),
  index('subscriptions_owner_account_idx').on(t.userId, t.accountId),
  index('subscriptions_owner_category_idx').on(t.userId, t.categoryId),
  check('subscriptions_positive_amount', sql`${t.amountMinor} > 0`),
]);

export const subscriptionPayments = pgTable('subscription_payments', {
  userId: owner(),
  id: id().notNull(),
  subscriptionId: id('subscription_id').notNull(),
  dueEpochDay: integer('due_epoch_day').notNull(),
  entryId: id('entry_id').notNull(),
}, (t) => [
  key(t),
  foreignKey({
    columns: [t.userId, t.subscriptionId], foreignColumns: [subscriptions.userId, subscriptions.id],
  }),
  foreignKey({ columns: [t.userId, t.entryId], foreignColumns: [entries.userId, entries.id] }),
  unique('payments_owner_due_unique').on(t.userId, t.subscriptionId, t.dueEpochDay),
  unique('payments_owner_entry_unique').on(t.userId, t.entryId),
]);

export const events = pgTable('events', {
  userId: owner(),
  id: id().notNull(),
  title: text().notNull(),
  startsAtMillis: millis('starts_at_millis').notNull(),
  endsAtMillis: millis('ends_at_millis').notNull(),
  zoneId: zone(),
  allDay: boolean('all_day').notNull(),
  location: text().notNull(),
  recurrence: recurrence(),
  notes: text().notNull(),
  revision: millis('series_revision').notNull(),
}, (t) => [
  key(t),
  check('events_valid_time', sql`${t.startsAtMillis} < ${t.endsAtMillis} AND ${t.revision} >= 0`),
]);

export const reminders = pgTable('reminders', {
  userId: owner(),
  id: id().notNull(),
  title: text().notNull(),
  dueAtMillis: millis('due_at_millis'),
  completedAtMillis: millis('completed_at_millis'),
  recurrence: recurrence(),
  notes: text().notNull(),
  zoneId: zone(),
  dateOnly: boolean('date_only').notNull(),
  revision: millis('series_revision').notNull(),
}, (t) => [
  key(t),
  check('reminders_valid_revision', sql`${t.revision} >= 0`),
]);

export const reminderCompletions = pgTable('reminder_completions', {
  userId: owner(),
  id: varchar({ length: 1100 }).notNull(),
  reminderId: id('reminder_id').notNull(),
  revision: millis('series_revision').notNull(),
  occurrenceEpochDay: integer('occurrence_epoch_day').notNull(),
  completedAtMillis: millis('completed_at_millis').notNull(),
}, (t) => [
  key(t),
  foreignKey({ columns: [t.userId, t.reminderId], foreignColumns: [reminders.userId, reminders.id] }),
  unique('reminder_completions_occurrence_unique').on(
    t.userId, t.reminderId, t.revision, t.occurrenceEpochDay,
  ),
]);

export const libraryItems = pgTable('library_items', {
  userId: owner(),
  id: id().notNull(),
  title: text().notNull(),
  kind: varchar({ length: 6 }).$type<RecordData['libraryItems']['kind']>().notNull(),
  status: varchar({ length: 9 }).$type<RecordData['libraryItems']['status']>().notNull(),
  progress: integer().notNull(),
  total: integer(),
  updatedAtMillis: millis('updated_at_millis').notNull(),
  subtitle: text().notNull(),
  description: text().notNull(),
  releaseYear: integer('release_year'),
  rating: integer(),
  notes: text().notNull(),
  addedAtMillis: millis('added_at_millis').notNull(),
  startedEpochDay: integer('started_epoch_day'),
  completedEpochDay: integer('completed_epoch_day'),
  favorite: boolean().notNull(),
  provider: varchar({ length: 11 }).$type<NonNullable<RecordData['libraryItems']['provider']>>(),
  providerId: id('provider_id'),
  season: integer(),
  episode: integer(),
  totalSeasons: integer('total_seasons'),
  platform: varchar({ length: 11 }).$type<RecordData['libraryItems']['platform']>().notNull(),
  hoursPlayedMinutes: integer('hours_played_minutes'),
  completionPercent: integer('completion_percent'),
  author: text().notNull(),
  isbn: text().notNull(),
}, (t) => [
  key(t),
  unique('library_owner_provider_unique').on(t.userId, t.kind, t.provider, t.providerId),
  check('library_valid_progress', sql`${t.progress} >= 0 AND (${t.total} IS NULL OR
    (${t.total} > 0 AND ${t.progress} <= ${t.total}))`),
  check('library_paired_provider', sql`(${t.provider} IS NULL) = (${t.providerId} IS NULL)`),
]);

export const syncState = pgTable('sync_state', {
  userId: owner().primaryKey(),
  cursor: exact('cursor').notNull().default(sql`0`),
  initializationId: uuid('initialization_id'),
  initializationComplete: boolean('initialization_complete').notNull().default(false),
}, (t) => [
  check('sync_state_valid_cursor', sql`${t.cursor} >= 0`),
  check('sync_state_valid_init', sql`NOT ${t.initializationComplete} OR ${t.initializationId} IS NOT NULL`),
]);

const recordIdentity = {
  kind: kind('kind').notNull(),
  recordId: varchar('record_id', { length: 1100 }).notNull(),
};

export const syncRecords = pgTable('sync_records', {
  userId: owner(),
  ...recordIdentity,
  revision: exact('revision').notNull(),
  deleted: boolean().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }),
  deletedAt: timestamp('deleted_at', { withTimezone: true, precision: 3 }),
  googleEventId: text('google_event_id'),
  googleEtag: text('google_etag'),
  googleUpdatedAt: timestamp('google_updated_at', { withTimezone: true, precision: 3 }),
  googleInsertId: uuid('google_insert_id'),
  googlePending: boolean('google_pending').notNull().default(false),
}, (t) => [
  primaryKey({ columns: [t.userId, t.kind, t.recordId] }),
  check('sync_records_positive_revision', sql`${t.revision} > 0`),
  uniqueIndex('sync_records_owner_google_event_idx').on(t.userId, t.googleEventId),
  index('sync_records_google_pending_idx').on(t.userId).where(sql`${t.googlePending}`),
]);

export const syncChanges = pgTable('sync_changes', {
  userId: owner(),
  cursor: exact('cursor').notNull(),
  commitCursor: exact('commit_cursor').notNull(),
  ...recordIdentity,
  revision: exact('revision').notNull(),
  data: jsonb().$type<RecordData[keyof RecordData]>(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.cursor] }),
  foreignKey({
    name: 'sync_changes_record_fk',
    columns: [t.userId, t.kind, t.recordId],
    foreignColumns: [syncRecords.userId, syncRecords.kind, syncRecords.recordId],
  }).onDelete('cascade'),
  check('sync_changes_valid_order', sql`${t.cursor} > 0 AND ${t.commitCursor} >= ${t.cursor}`),
]);

export interface RecordedOutcome {
  operationId: string;
  revision: string;
  cursor: string;
}

export const syncReceipts = pgTable('sync_receipts', {
  userId: owner(),
  operationId: uuid('operation_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  fingerprint: char({ length: 64 }).notNull(),
  outcome: jsonb().$type<RecordedOutcome>().notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.operationId] }),
]);
