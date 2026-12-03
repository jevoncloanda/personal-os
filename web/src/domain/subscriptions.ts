import { recordsOf, type Snapshot, type SyncedRecord } from '../cloud/sync';
import { occurrenceDays, onOrAfter } from './schedule';

export function unpaidRenewals(snapshot: Snapshot, start: number, end: number) {
  const paid = new Set(recordsOf(snapshot, 'subscriptionPayments').map(({ data }) => (
    JSON.stringify([data.subscriptionId, data.dueEpochDay])
  )));
  return recordsOf(snapshot, 'subscriptions').filter(({ data }) => data.active)
    .flatMap((plan) => Array.from(occurrenceDays(
      plan.data.recurrence, plan.data.nextDueEpochDay, start, end,
    )).filter((day) => !paid.has(JSON.stringify([plan.id, day]))).map((day) => ({ plan, day })))
    .sort((left, right) => left.day - right.day || left.plan.data.name.localeCompare(right.plan.data.name));
}

export function nextUnpaid(snapshot: Snapshot, plan: SyncedRecord<'subscriptions'>) {
  const { data } = plan;
  const paid = new Set(recordsOf(snapshot, 'subscriptionPayments').filter((item) => (
    item.data.subscriptionId === plan.id
  )).map((item) => item.data.dueEpochDay));
  let day = onOrAfter(data.recurrence, data.nextDueEpochDay, data.nextDueEpochDay);
  while (day !== undefined && paid.has(day)) {
    day = onOrAfter(data.recurrence, data.nextDueEpochDay, day + 1);
  }
  return day;
}
