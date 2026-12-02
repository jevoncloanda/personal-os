import { Type, type Static, type TSchema } from 'typebox';

export const recordKinds = [
  'accounts', 'categories', 'entries', 'budgets', 'subscriptions', 'subscriptionPayments',
  'events', 'reminders', 'reminderCompletions', 'libraryItems',
] as const;
export type RecordKind = typeof recordKinds[number];

const nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const closed = { additionalProperties: false };
const text = Type.String({ maxLength: 8192 });
const title = Type.String({ minLength: 1, maxLength: 8192, pattern: '\\S' });
export const recordId = Type.String({ minLength: 1, maxLength: 200, pattern: '\\S' });
export const completionId = Type.String({
  maxLength: 1100,
  pattern: '^[A-Za-z0-9_-]+\\.[0-9]+\\.-?[0-9]+$',
});
const reference = nullable(recordId);
const currency = Type.String({ pattern: '^[A-Z]{3}$' });
const positiveMinor = Type.String({ pattern: '^[1-9][0-9]{0,18}$' });
const signedMinor = Type.String({ pattern: '^(0|-?[1-9][0-9]{0,18})$' });
export const firstDay = -719162;
export const lastDay = 2932896;
export const dayMillis = 86_400_000;
const day = Type.Integer({ minimum: firstDay, maximum: lastDay });
const instant = Type.Integer({
  minimum: firstDay * dayMillis,
  maximum: (lastDay + 1) * dayMillis - 1,
});
const nonnegativeInstant = Type.Integer({ minimum: 0, maximum: (lastDay + 1) * dayMillis - 1 });
const zone = Type.String({ minLength: 1, maxLength: 100 });
const seriesRevision = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const quantity = Type.Integer({ minimum: 0, maximum: 2_147_483_647 });
const positiveQuantity = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });
const recurrence = Type.Object({
  frequency: nullable(Type.Enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'])),
  interval: positiveQuantity,
  anchorEpochDay: day,
  untilEpochDay: nullable(day),
}, closed);
export type Recurrence = Static<typeof recurrence>;

export const account = Type.Object({
  name: title,
  currencyCode: currency,
  openingBalanceMinor: signedMinor,
  archived: Type.Boolean(),
  type: Type.Enum(['CASH', 'BANK', 'E_WALLET', 'INVESTMENT', 'OTHER']),
  notes: text,
}, closed);

export const category = Type.Object({
  name: title,
  kind: nullable(Type.Enum(['EXPENSE', 'INCOME'])),
  archived: Type.Boolean(),
}, closed);

export const entry = Type.Object({
  kind: Type.Enum(['EXPENSE', 'INCOME', 'TRANSFER']),
  amountMinor: positiveMinor,
  currencyCode: currency,
  occurredOnEpochDay: day,
  fromAccountId: reference,
  toAccountId: reference,
  categoryId: reference,
  note: text,
  minuteOfDay: Type.Integer({ minimum: 0, maximum: 1439 }),
}, closed);

export const budget = Type.Object({
  name: title,
  currencyCode: currency,
  limitMinor: positiveMinor,
  startEpochDay: day,
  endExclusiveEpochDay: Type.Integer({ minimum: firstDay, maximum: lastDay + 1 }),
  categoryId: reference,
}, closed);

export const subscription = Type.Object({
  name: title,
  amountMinor: positiveMinor,
  currencyCode: currency,
  nextDueEpochDay: day,
  active: Type.Boolean(),
  recurrence,
  description: text,
  notes: text,
  accountId: reference,
  categoryId: reference,
}, closed);

export const payment = Type.Object({
  subscriptionId: recordId,
  dueEpochDay: day,
  entryId: recordId,
}, closed);

export const event = Type.Object({
  title,
  startsAtMillis: instant,
  endsAtMillis: instant,
  zoneId: zone,
  allDay: Type.Boolean(),
  location: text,
  recurrence,
  notes: text,
  revision: seriesRevision,
}, closed);

export const reminder = Type.Object({
  title,
  dueAtMillis: nullable(instant),
  completedAtMillis: nullable(instant),
  recurrence,
  notes: text,
  zoneId: zone,
  dateOnly: Type.Boolean(),
  revision: seriesRevision,
}, closed);

export const completion = Type.Object({
  reminderId: recordId,
  revision: seriesRevision,
  occurrenceEpochDay: day,
  completedAtMillis: instant,
}, closed);

export const library = Type.Object({
  title,
  kind: Type.Enum(['MOVIE', 'SERIES', 'GAME', 'BOOK']),
  status: Type.Enum(['PLANNED', 'ACTIVE', 'COMPLETED', 'DROPPED', 'ON_HOLD']),
  progress: quantity,
  total: nullable(positiveQuantity),
  updatedAtMillis: nonnegativeInstant,
  subtitle: text,
  description: text,
  releaseYear: nullable(Type.Integer({ minimum: 1, maximum: 9999 })),
  rating: nullable(Type.Integer({ minimum: 1, maximum: 5 })),
  notes: text,
  addedAtMillis: nonnegativeInstant,
  startedEpochDay: nullable(day),
  completedEpochDay: nullable(day),
  favorite: Type.Boolean(),
  provider: nullable(Type.Literal('openlibrary')),
  providerId: nullable(Type.String({ maxLength: 200, pattern: '^/works/OL[0-9]+W$' })),
  season: nullable(positiveQuantity),
  episode: nullable(quantity),
  totalSeasons: nullable(positiveQuantity),
  platform: Type.Enum(['', 'PC', 'PlayStation', 'Xbox', 'Nintendo', 'Other']),
  hoursPlayedMinutes: nullable(Type.Integer({ minimum: 0, maximum: 60_000_000 })),
  completionPercent: nullable(Type.Integer({ minimum: 0, maximum: 100 })),
  author: text,
  isbn: text,
}, closed);

export const recordSchemas = {
  accounts: account,
  categories: category,
  entries: entry,
  budgets: budget,
  subscriptions: subscription,
  subscriptionPayments: payment,
  events: event,
  reminders: reminder,
  reminderCompletions: completion,
  libraryItems: library,
};

export type RecordData = { [K in RecordKind]: Static<typeof recordSchemas[K]> };
