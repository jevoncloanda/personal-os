import { and, eq } from 'drizzle-orm';
import { subscriptionPayments, subscriptions } from '../db/sync-schema.js';
import { calendarOnOrAfter, validateRecurrence } from './calendar.js';
import type { MutationContext } from './changes.js';
import { requireDomain } from './conflict.js';
import type { PaymentOperation } from './contract.js';
import {
  deleteEntry, findAccount, findCategory, findEntry, isBudgetOnly, minorUnits,
  putEntry, validateCurrency,
} from './money.js';
import type { RecordData } from './records.js';

type Plan = RecordData['subscriptions'];
type Payment = RecordData['subscriptionPayments'];
type Billing = Pick<Plan, 'nextDueEpochDay' | 'recurrence'>;

function renewal(plan: Billing, day: number) {
  return calendarOnOrAfter(
    plan.recurrence, plan.nextDueEpochDay, Math.max(day, plan.nextDueEpochDay),
  );
}

function nextUnpaid(plan: Billing, paid: Set<number>) {
  let day = renewal(plan, plan.nextDueEpochDay);
  while (day !== undefined && paid.has(day)) {
    day = renewal(plan, day + 1);
  }
  return day;
}

async function findPlan(context: MutationContext, id: string) {
  const [plan] = await context.tx.select().from(subscriptions)
    .where(context.row(subscriptions, id));
  if (!plan) return undefined;
  const { amountMinor, userId: _userId, id: _id, ...data } = plan;
  return { ...data, amountMinor: amountMinor.toString() };
}

async function paidDays(context: MutationContext, planId: string) {
  const rows = await context.tx.select({ day: subscriptionPayments.dueEpochDay })
    .from(subscriptionPayments).where(and(
      context.owned(subscriptionPayments), eq(subscriptionPayments.subscriptionId, planId),
    ));
  return new Set(rows.map(({ day }) => day));
}

async function savePlan(context: MutationContext, id: string, data: Plan) {
  const row = { ...data, amountMinor: minorUnits(data.amountMinor) };
  await context.tx.insert(subscriptions).values({ userId: context.userId, id, ...row })
    .onConflictDoUpdate({ target: [subscriptions.userId, subscriptions.id], set: row });
  return context.publish('subscriptions', id, data);
}

export async function putSubscription(context: MutationContext, id: string, data: Plan) {
  validateCurrency(data.currencyCode);
  const old = await findPlan(context, id);
  const paid = await paidDays(context, id);
  requireDomain(paid.size === 0 || old?.currencyCode === data.currencyCode,
    'subscription_currency_in_use');
  if (data.accountId !== null) {
    const account = await findAccount(context, data.accountId);
    requireDomain(account, 'reference_unavailable');
    requireDomain(!isBudgetOnly(account) && account.currencyCode === data.currencyCode &&
      (context.initializing || !account.archived || old?.accountId === data.accountId),
    'incompatible_subscription_account');
  }
  if (data.categoryId !== null) {
    const category = await findCategory(context, data.categoryId);
    requireDomain(category, 'reference_unavailable');
    requireDomain(category.kind !== 'INCOME' &&
      (context.initializing || !category.archived || old?.categoryId === data.categoryId),
    'incompatible_subscription_category');
  }
  validateRecurrence(data.recurrence, data.nextDueEpochDay, context.initializing);
  if (context.initializing) return savePlan(context, id, data);

  requireDomain(renewal(data, data.nextDueEpochDay) === data.nextDueEpochDay,
    'invalid_subscription_renewal');
  const next = nextUnpaid(data, paid);
  return savePlan(context, id, {
    ...data, nextDueEpochDay: next ?? data.nextDueEpochDay, active: data.active && next !== undefined,
  });
}

async function savePayment(context: MutationContext, id: string, data: Payment) {
  await context.tx.insert(subscriptionPayments).values({ userId: context.userId, id, ...data });
  return context.publish('subscriptionPayments', id, data);
}

function validateExpense(expense: { kind: string; currencyCode: string }, plan: Plan) {
  requireDomain(expense.kind === 'EXPENSE' && expense.currencyCode === plan.currencyCode,
    'incompatible_payment_expense');
}

export async function mutatePayment(context: MutationContext, operation: PaymentOperation) {
  const { id } = operation;
  if (operation.action === 'import') {
    requireDomain(context.initializing, 'import_requires_initialization');
    await context.expect('subscriptionPayments', id, null);
    const { data } = operation;
    const plan = await findPlan(context, data.subscriptionId);
    const expense = await findEntry(context, data.entryId);
    requireDomain(plan && expense, 'reference_unavailable');
    validateExpense(expense, plan);
    return savePayment(context, id, data);
  }

  if (operation.action === 'record') {
    await context.expect('subscriptionPayments', id, null);
    const { data, expense } = operation;
    await context.expect('subscriptions', data.subscriptionId, operation.expectedSubscriptionRevision);
    const plan = await findPlan(context, data.subscriptionId);
    requireDomain(plan?.active && renewal(plan, data.dueEpochDay) === data.dueEpochDay,
      'invalid_subscription_renewal');
    const paid = await paidDays(context, data.subscriptionId);
    requireDomain(!paid.has(data.dueEpochDay), 'subscription_renewal_paid');
    validateExpense(expense, plan);
    await context.expect('entries', data.entryId, null);
    await putEntry(context, data.entryId, expense);
    const revision = await savePayment(context, id, data);
    paid.add(data.dueEpochDay);
    const next = nextUnpaid(plan, paid);
    await savePlan(context, data.subscriptionId, {
      ...plan, nextDueEpochDay: next ?? plan.nextDueEpochDay, active: next !== undefined,
    });
    return revision;
  }

  await context.expect('subscriptionPayments', id, operation.expectedRevision);
  const [payment] = await context.tx.select().from(subscriptionPayments)
    .where(context.row(subscriptionPayments, id));
  await context.expect('entries', payment.entryId, operation.expectedEntryRevision);
  const plan = await findPlan(context, payment.subscriptionId);
  requireDomain(plan, 'reference_unavailable');
  if (operation.action === 'correct') {
    validateExpense(operation.expense, plan);
    await putEntry(context, payment.entryId, operation.expense, true);
    return operation.expectedRevision;
  }

  await context.expect('subscriptions', payment.subscriptionId, operation.expectedSubscriptionRevision);
  await context.tx.delete(subscriptionPayments).where(context.row(subscriptionPayments, id));
  const revision = await context.publish('subscriptionPayments', id, null);
  await deleteEntry(context, payment.entryId);
  const schedule = { ...plan, nextDueEpochDay: plan.recurrence.anchorEpochDay };
  if (payment.dueEpochDay < plan.nextDueEpochDay &&
      renewal(schedule, payment.dueEpochDay) === payment.dueEpochDay) {
    await savePlan(context, payment.subscriptionId, { ...plan, nextDueEpochDay: payment.dueEpochDay });
  }
  return revision;
}
