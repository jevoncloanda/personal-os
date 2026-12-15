import { recordsOf, type Snapshot } from '../cloud/sync';
import { dateInput, epochDay, formatDay, monthBounds } from '../domain/dates';
import { categorySpending, money, monthlyBudget, periodExpenses, spendingPercent, sumExpenses } from '../domain/money';
import { scheduleItems } from '../domain/schedule';
import { unpaidRenewals } from '../domain/subscriptions';
import type { TodayData } from './Today';

export function projectToday(snapshot: Snapshot, currency: string, date: string): TodayData {
  const { start, end } = monthBounds(date.slice(0, 7));
  const today = epochDay(date);
  const entries = recordsOf(snapshot, 'entries');
  const selected = monthlyBudget(recordsOf(snapshot, 'budgets'), currency, start, end);
  const spend = periodExpenses(entries, currency, start, end);
  const spent = sumExpenses(spend);
  const limit = selected ? BigInt(selected.data.limitMinor) : 0n;
  const categories = new Map(recordsOf(snapshot, 'categories').map(({ id, data }) => [id, data.name]));
  const elapsed = BigInt(today - start + 1);
  const spentThroughToday = sumExpenses(periodExpenses(spend, currency, start, today + 1));
  const remaining = limit - spent;
  const renewals = unpaidRenewals(snapshot, today, today + 8);
  const items = scheduleItems(snapshot, today, today + 8).filter((item) => !item.complete);
  const enjoying = recordsOf(snapshot, 'libraryItems')
    .filter(({ data }) => data.status === 'ACTIVE')
    .sort((a, b) => b.data.updatedAtMillis - a.data.updatedAtMillis)
    .slice(0, 4)
    .map(({ id, data }) => {
      const kindLabel = { MOVIE: 'Watching', SERIES: 'Watching', GAME: 'Playing', BOOK: 'Reading' }[data.kind];
      const progress = data.kind === 'GAME' && data.completionPercent !== null
        ? `${data.completionPercent}%`
        : data.kind === 'SERIES' && data.season !== null
          ? `S${data.season}${data.episode !== null ? ` E${data.episode}` : ''}`
          : data.total !== null
            ? `${data.progress}/${data.total}`
            : data.progress ? String(data.progress) : '';
      return {
        id,
        title: data.title,
        detail: [kindLabel, data.author || data.subtitle].filter(Boolean).join(' · '),
        progress,
      };
    });

  return {
    budget: selected && limit > 0n ? {
      month: formatDay(start, { month: 'long', year: 'numeric' }),
      remaining: money(remaining < 0n ? -remaining : remaining, currency),
      over: remaining < 0n,
      spent: money(spent, currency),
      limit: money(limit, currency),
      currency,
      percent: spendingPercent(spent, limit),
      dailyAverage: money((spentThroughToday + elapsed / 2n) / elapsed, currency),
      daysLeft: end - today - 1,
    } : null,
    categoryTotals: categorySpending(spend, categories).slice(0, 3),
    currency,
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
      reminder: item.record.kind === 'reminders' ? item : undefined,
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
    enjoying,
  };
}
