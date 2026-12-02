import { and, eq, gt, isNull, lt, ne, or, sql } from 'drizzle-orm';
import {
  accounts, budgets, categories, entries, subscriptionPayments, subscriptions,
} from '../db/sync-schema.js';
import { isCalendarMonth } from './calendar.js';
import type { MutationContext } from './changes.js';
import { requireDomain } from './conflict.js';
import type { RecordData } from './records.js';

const minimumMinor = -9_223_372_036_854_775_808n;
export const maximumMinor = 9_223_372_036_854_775_807n;
const budgetPrefix = 'poros:budget:';
const budgetMarker = 'Poros budget-only bookkeeping';

const currencies = new Set(Intl.supportedValuesOf('currency'));
currencies.delete('XDR');
currencies.delete('XSU');
// Java Currency accepts these historical and accounting ISO codes as monetary units.
for (const code of (
  'ADP AFA ATS AYM AZM BEF BGL BOV BYB BYR CHE CHW CLF COU CSD CYP DEM EEK ESP FIM FRF ' +
  'GHC GRD GWP IEP ITL LTL LUF LVL MGF MRO MTL MXV MZM NLG PTE ROL RUR SDD SIT SKK SRG ' +
  'STD TMM TPE TRL USN USS UYI VEB VED VEF XAD YUM ZMK ZWD ZWN ZWR'
).split(' ')) currencies.add(code);

export function validateCurrency(code: string) {
  requireDomain(currencies.has(code), 'invalid_currency');
}

export function minorUnits(value: string) {
  const amount = BigInt(value);
  requireDomain(amount >= minimumMinor && amount <= maximumMinor, 'amount_out_of_range');
  return amount;
}

const budgetId = (currency: string) => `${budgetPrefix}${currency}`;
export function isBudgetOnly(account: typeof accounts.$inferSelect) {
  return account.id === budgetId(account.currencyCode) && account.notes === budgetMarker;
}

export async function findAccount(context: MutationContext, id: string) {
  const [account] = await context.tx.select().from(accounts).where(context.row(accounts, id));
  return account;
}

export async function findCategory(context: MutationContext, id: string) {
  const [category] = await context.tx.select().from(categories).where(context.row(categories, id));
  return category;
}

export async function findEntry(context: MutationContext, id: string) {
  const [entry] = await context.tx.select().from(entries).where(context.row(entries, id));
  return entry;
}

async function linkedEntry(context: MutationContext, id: string) {
  const [payment] = await context.tx.select({ id: subscriptionPayments.id })
    .from(subscriptionPayments).where(and(
      context.owned(subscriptionPayments), eq(subscriptionPayments.entryId, id),
    ));
  return payment !== undefined;
}

export async function putAccount(
  context: MutationContext,
  id: string,
  data: RecordData['accounts'],
) {
  validateCurrency(data.currencyCode);
  const old = await findAccount(context, id);
  const openingBalanceMinor = minorUnits(data.openingBalanceMinor);
  if (id.startsWith(budgetPrefix)) {
    requireDomain(!old && id === budgetId(data.currencyCode) && data.notes === budgetMarker &&
      !data.archived && data.type === 'OTHER' && openingBalanceMinor === 0n &&
      (context.initializing || data.name === 'Budget only'), 'invalid_budget_only_account');
  }
  if (old && old.currencyCode !== data.currencyCode) {
    const [entry] = await context.tx.select({ id: entries.id }).from(entries).where(and(
      context.owned(entries), or(eq(entries.fromAccountId, id), eq(entries.toAccountId, id)),
    )).limit(1);
    const [plan] = await context.tx.select({ id: subscriptions.id }).from(subscriptions).where(and(
      context.owned(subscriptions), eq(subscriptions.accountId, id),
    )).limit(1);
    requireDomain(!entry && !plan, 'account_currency_in_use');
  }
  const row = { ...data, openingBalanceMinor };
  await context.tx.insert(accounts).values({ userId: context.userId, id, ...row })
    .onConflictDoUpdate({ target: [accounts.userId, accounts.id], set: row });
  context.ledgerChanged = true;
  return context.publish('accounts', id, data);
}

export async function putCategory(
  context: MutationContext,
  id: string,
  data: RecordData['categories'],
) {
  const old = await findCategory(context, id);
  requireDomain(!old || old.kind === data.kind, 'category_kind_immutable');
  await context.tx.insert(categories).values({ userId: context.userId, id, ...data })
    .onConflictDoUpdate({ target: [categories.userId, categories.id], set: data });
  return context.publish('categories', id, data);
}

export async function putEntry(
  context: MutationContext,
  id: string,
  data: RecordData['entries'],
  updatingPayment = false,
) {
  validateCurrency(data.currencyCode);
  const old = await findEntry(context, id);
  requireDomain(updatingPayment || !old || !(await linkedEntry(context, id)), 'linked_entry');
  const { kind, fromAccountId, toAccountId, categoryId } = data;
  requireDomain(
    (kind === 'EXPENSE' && fromAccountId !== null && toAccountId === null) ||
    (kind === 'INCOME' && fromAccountId === null && toAccountId !== null) ||
    (kind === 'TRANSFER' && fromAccountId !== null && toAccountId !== null &&
      fromAccountId !== toAccountId && categoryId === null),
    'invalid_entry_accounts',
  );

  if (kind === 'EXPENSE' && fromAccountId === budgetId(data.currencyCode) &&
      !context.initializing && !(await findAccount(context, fromAccountId))) {
    await context.expect('accounts', fromAccountId, null);
    await putAccount(context, fromAccountId, {
      name: 'Budget only',
      currencyCode: data.currencyCode,
      openingBalanceMinor: '0',
      archived: false,
      type: 'OTHER',
      notes: budgetMarker,
    });
  }

  for (const accountId of [fromAccountId, toAccountId]) {
    if (accountId === null) continue;
    const account = await findAccount(context, accountId);
    requireDomain(account, 'reference_unavailable');
    requireDomain(account.currencyCode === data.currencyCode &&
      (!isBudgetOnly(account) || (kind === 'EXPENSE' && accountId === fromAccountId)) &&
      (context.initializing || !account.archived ||
        accountId === old?.fromAccountId || accountId === old?.toAccountId),
    'incompatible_entry_account');
  }
  if (categoryId !== null) {
    const category = await findCategory(context, categoryId);
    requireDomain(category, 'reference_unavailable');
    requireDomain((category.kind === null || category.kind === kind) &&
      (context.initializing || !category.archived || old?.categoryId === categoryId),
    'incompatible_entry_category');
  }
  const row = { ...data, amountMinor: minorUnits(data.amountMinor) };
  await context.tx.insert(entries).values({ userId: context.userId, id, ...row })
    .onConflictDoUpdate({ target: [entries.userId, entries.id], set: row });
  context.ledgerChanged = true;
  return context.publish('entries', id, data);
}

export async function deleteEntry(context: MutationContext, id: string) {
  requireDomain(!(await linkedEntry(context, id)), 'linked_entry');
  await context.tx.delete(entries).where(context.row(entries, id));
  context.ledgerChanged = true;
  return context.publish('entries', id, null);
}

export async function putBudget(
  context: MutationContext,
  id: string,
  data: RecordData['budgets'],
) {
  validateCurrency(data.currencyCode);
  const [old] = await context.tx.select().from(budgets).where(context.row(budgets, id));
  const samePeriod = old?.startEpochDay === data.startEpochDay &&
    old.endExclusiveEpochDay === data.endExclusiveEpochDay;
  requireDomain(data.endExclusiveEpochDay > data.startEpochDay &&
    (context.initializing || samePeriod || isCalendarMonth(data.startEpochDay, data.endExclusiveEpochDay)),
    'invalid_budget_period');
  if (data.categoryId !== null) {
    const category = await findCategory(context, data.categoryId);
    requireDomain(category, 'reference_unavailable');
    requireDomain(category.kind !== 'INCOME' &&
      (context.initializing || !category.archived || old?.categoryId === data.categoryId),
    'incompatible_budget_category');
  }
  if (!context.initializing) {
    const [overlap] = await context.tx.select({ id: budgets.id }).from(budgets).where(and(
      context.owned(budgets),
      ne(budgets.id, id),
      eq(budgets.currencyCode, data.currencyCode),
      data.categoryId === null ? isNull(budgets.categoryId) : eq(budgets.categoryId, data.categoryId),
      lt(budgets.startEpochDay, data.endExclusiveEpochDay),
      gt(budgets.endExclusiveEpochDay, data.startEpochDay),
    )).limit(1);
    requireDomain(!overlap, 'overlapping_budget');
  }
  const row = { ...data, limitMinor: minorUnits(data.limitMinor) };
  await context.tx.insert(budgets).values({ userId: context.userId, id, ...row })
    .onConflictDoUpdate({ target: [budgets.userId, budgets.id], set: row });
  return context.publish('budgets', id, data);
}

export async function checkLedger(context: MutationContext) {
  // PostgreSQL SUM(bigint) returns numeric, so even overflowing intermediates compare exactly.
  const result = await context.tx.execute<{ overflow: boolean }>(sql`
    WITH owned_entries AS (
      SELECT * FROM entries WHERE user_id = ${context.userId}
    ), incoming AS (
      SELECT to_account_id AS id, SUM(amount_minor) AS total
      FROM owned_entries WHERE to_account_id IS NOT NULL GROUP BY to_account_id
    ), outgoing AS (
      SELECT from_account_id AS id, SUM(amount_minor) AS total
      FROM owned_entries WHERE from_account_id IS NOT NULL GROUP BY from_account_id
    )
    SELECT (
      EXISTS (
        SELECT 1 FROM owned_entries GROUP BY currency_code, kind
        HAVING SUM(amount_minor) > ${maximumMinor.toString()}::numeric
      ) OR EXISTS (
        SELECT 1
        FROM accounts a
        LEFT JOIN incoming i ON i.id = a.id
        LEFT JOIN outgoing o ON o.id = a.id
        WHERE a.user_id = ${context.userId} AND (
          i.total > ${maximumMinor.toString()}::numeric OR
          o.total > ${maximumMinor.toString()}::numeric OR
          a.opening_balance_minor + COALESCE(i.total, 0) - COALESCE(o.total, 0)
            NOT BETWEEN ${minimumMinor.toString()}::numeric AND ${maximumMinor.toString()}::numeric
        )
      )
    ) AS overflow
  `);
  requireDomain(!result.rows[0].overflow, 'ledger_overflow');
}
