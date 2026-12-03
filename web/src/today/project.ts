import { recordsOf, type Snapshot } from '../cloud/sync';
import { dateInput, epochDay, formatDay, monthBounds } from '../domain/dates';
import { budgetSpent, money } from '../domain/money';
import { scheduleItems } from '../domain/schedule';
import { unpaidRenewals } from '../domain/subscriptions';
import type { TodayData } from './Today';

export function projectToday(snapshot: Snapshot, currency: string, date: string): TodayData {
  const { start, end } = monthBounds(date.slice(0, 7));
  const today = epochDay(date);
  const entries = recordsOf(snapshot, 'entries');
  const selected = recordsOf(snapshot, 'budgets').filter(({ data }) => (
    data.currencyCode === currency && data.categoryId === null &&
    data.startEpochDay === start && data.endExclusiveEpochDay === end
  )).sort((a, b) => a.id.localeCompare(b.id))[0];
  const spent = selected ? budgetSpent(selected.data, entries) : 0n;
  const limit = selected ? BigInt(selected.data.limitMinor) : 0n;
  const categories = new Map(recordsOf(snapshot, 'categories').map(({ id, data }) => [id, data.name]));
  const renewals = unpaidRenewals(snapshot, today, today + 8);
  const items = scheduleItems(snapshot, today, today + 8).filter((item) => !item.complete);

  return {
    budget: selected && limit > 0n ? {
      month: formatDay(start, { month: 'long', year: 'numeric' }),
      remaining: money(limit - spent, currency),
      spent: money(spent, currency),
      limit: money(limit, currency),
      currency,
      percent: Number((spent * 100n + limit / 2n) / limit),
    } : null,
    expenses: entries.filter(({ data }) => (
      data.kind === 'EXPENSE' && data.currencyCode === currency && data.occurredOnEpochDay <= today
    )).sort((a, b) => b.data.occurredOnEpochDay - a.data.occurredOnEpochDay ||
      b.data.minuteOfDay - a.data.minuteOfDay).slice(0, 5).map(({ id, data }) => ({
      id, title: data.note || 'Expense', category: categories.get(data.categoryId ?? ''),
      date: formatDay(data.occurredOnEpochDay, { month: 'short', day: 'numeric' }),
      amount: money(-BigInt(data.amountMinor), data.currencyCode),
    })),
    todayItems: items.filter((item) => item.day === today).slice(0, 6).map((item) => ({
      id: item.key, title: item.title, detail: item.detail,
      kind: item.record.kind === 'events' ? 'Event' : 'Reminder',
    })),
    upcoming: items.flatMap((item) => item.day !== null && item.day > today ? [{
      id: item.key, title: item.title, detail: item.detail, date: dateInput(item.day),
      day: dateInput(item.day).slice(-2), month: formatDay(item.day, { month: 'short' }),
    }] : []).slice(0, 6),
    renewals: renewals.slice(0, 5).map(({ plan, day }) => ({
      id: `${plan.id}:${day}`, title: plan.data.name,
      detail: formatDay(day, { month: 'short', day: 'numeric' }),
      amount: money(plan.data.amountMinor, plan.data.currencyCode),
    })),
  };
}
