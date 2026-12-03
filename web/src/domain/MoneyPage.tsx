import { useState } from 'react';
import { recordsOf, type Snapshot, type SyncedRecord } from '../cloud/sync';
import type { CloudData } from '../cloud/useSync';
import { dateInput, epochDay, formatDay, localDate, monthBounds } from './dates';
import { Editor, field } from './Editor';
import { budgetAccountId, budgetSpent, currencyCode, minorInput, money, parseMinor } from './money';

export function availableCurrencies(snapshot: Snapshot, preferred: string) {
  return [...new Set([
    preferred,
    ...recordsOf(snapshot, 'budgets').map(({ data }) => data.currencyCode),
    ...recordsOf(snapshot, 'entries').map(({ data }) => data.currencyCode),
  ])].sort();
}

export function MoneyPage({
  cloud, currency, setCurrency, addExpense,
}: {
  cloud: CloudData;
  currency: string;
  setCurrency: (currency: string) => void;
  addExpense: () => void;
}) {
  const [month, setMonth] = useState(localDate().slice(0, 7));
  const [budget, setBudget] = useState<SyncedRecord<'budgets'> | 'new' | null>(null);
  const [expense, setExpense] = useState<SyncedRecord<'entries'> | null>(null);
  const [categoryEditor, setCategoryEditor] = useState(false);
  const { start, end } = monthBounds(month);
  const categories = recordsOf(cloud.snapshot, 'categories');
  const allEntries = recordsOf(cloud.snapshot, 'entries');
  const linked = new Set(recordsOf(cloud.snapshot, 'subscriptionPayments').map(({ data }) => data.entryId));
  const budgets = recordsOf(cloud.snapshot, 'budgets').filter(({ data }) => (
    data.currencyCode === currency && data.startEpochDay < end && data.endExclusiveEpochDay > start
  )).sort((a, b) => Number(a.data.categoryId !== null) - Number(b.data.categoryId !== null));
  const entries = allEntries.filter(({ data }) => (
    data.kind === 'EXPENSE' && data.currencyCode === currency &&
    data.occurredOnEpochDay >= start && data.occurredOnEpochDay < end
  )).sort((a, b) => b.data.occurredOnEpochDay - a.data.occurredOnEpochDay ||
    b.data.minuteOfDay - a.data.minuteOfDay);
  const blocked = cloud.status !== 'Synced' || cloud.retryable;

  return (
    <div className="domain-stack">
      <div className="domain-toolbar">
        <label>Month <input type="month" value={month} onChange={(event) => {
          if (event.target.value) setMonth(event.target.value);
        }} /></label>
        <label>Currency <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
          {availableCurrencies(cloud.snapshot, currency).map((code) => <option key={code}>{code}</option>)}
        </select></label>
        <button className="secondary-button" onClick={() => setCategoryEditor(true)} disabled={blocked}>
          New category
        </button>
      </div>
      <section className="panel domain-list">
        <header className="domain-heading">
          <h2>Budgets</h2>
          <button className="secondary-button" onClick={() => setBudget('new')} disabled={blocked}>
            New budget
          </button>
        </header>
        {budgets.length === 0 && <p className="domain-empty">No budgets for this month and currency.</p>}
        <ul>
          {budgets.map((item) => {
            const { data, id } = item;
            const spent = budgetSpent(data, allEntries);
            const remaining = BigInt(data.limitMinor) - spent;
            const category = categories.find((record) => record.id === data.categoryId)?.data.name;
            return (
              <li key={id} className="domain-row">
                <div><strong>{data.name}</strong><p>{category ?? 'Overall'} · {formatDay(data.startEpochDay)}–{formatDay(data.endExclusiveEpochDay - 1)}</p></div>
                <span className="domain-number">{money(remaining, currency)} remaining / {money(data.limitMinor, currency)}</span>
                <button className="secondary-button" onClick={() => setBudget(item)} disabled={blocked} aria-label={`Edit ${data.name}`}>Edit</button>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="panel domain-list">
        <header className="domain-heading">
          <h2>Expenses</h2>
          <button className="primary-button" onClick={addExpense} disabled={blocked}>Add expense</button>
        </header>
        {entries.length === 0 && <p className="domain-empty">No expenses for this month and currency.</p>}
        <ul>
          {entries.map((item) => {
            const { data, id } = item;
            const category = categories.find((record) => record.id === data.categoryId)?.data.name;
            return (
              <li key={id} className="domain-row">
                <div>
                  <strong>{data.note || category || 'Expense'}</strong>
                  <p>{formatDay(data.occurredOnEpochDay)}{linked.has(id) ? ' · Subscription payment' : category && ` · ${category}`}</p>
                </div>
                <span className="domain-number">{money(data.amountMinor, currency)}</span>
                {!linked.has(id) && (
                  <button className="secondary-button" onClick={() => setExpense(item)} disabled={blocked}
                    aria-label={`Edit ${data.note || 'expense'}`}>Edit</button>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      {budget && (
        <BudgetEditor
          cloud={cloud} current={budget === 'new' ? undefined : budget}
          month={month} currency={currency} close={() => setBudget(null)}
        />
      )}
      {expense && (
        <ExpenseEditor cloud={cloud} currency={currency} current={expense} close={() => setExpense(null)} />
      )}
      {categoryEditor && (
        <Editor
          title="New expense category" close={() => setCategoryEditor(false)} blocked={blocked}
          submit={(values) => cloud.save({
            kind: 'categories', id: crypto.randomUUID(), action: 'put', expectedRevision: null,
            data: { name: field(values, 'name'), kind: 'EXPENSE', archived: false },
          })}
        >
          <label>Name<input name="name" maxLength={100} required /></label>
        </Editor>
      )}
    </div>
  );
}

export function ExpenseCategories({
  snapshot, selected, emptyLabel,
}: {
  snapshot: Snapshot;
  selected?: string | null;
  emptyLabel: string;
}) {
  return (
    <select name="category" defaultValue={selected ?? ''}>
      <option value="">{emptyLabel}</option>
      {recordsOf(snapshot, 'categories')
        .filter(({ id, data }) => (data.kind !== 'INCOME' && !data.archived) || id === selected)
        .map(({ id, data }) => <option key={id} value={id}>{data.name}</option>)}
    </select>
  );
}

function BudgetEditor({
  cloud, current, month, currency, close,
}: {
  cloud: CloudData;
  current?: SyncedRecord<'budgets'>;
  month: string;
  currency: string;
  close: () => void;
}) {
  const existing = current?.data;
  const initialMonth = existing ? dateInput(existing.startEpochDay).slice(0, 7) : month;
  const existingBounds = monthBounds(initialMonth);
  const irregular = existing && (existingBounds.start !== existing.startEpochDay ||
    existingBounds.end !== existing.endExclusiveEpochDay);

  return (
    <Editor
      title={current ? 'Edit budget' : 'New budget'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      remove={current && (() => cloud.save({
        kind: 'budgets', id: current.id, action: 'delete', expectedRevision: current.revision,
      }))}
      submit={(values) => {
        const code = currencyCode(field(values, 'currency'));
        const period = monthBounds(field(values, 'month'));
        return cloud.save({
          kind: 'budgets', id: current?.id ?? crypto.randomUUID(), action: 'put',
          expectedRevision: current?.revision ?? null,
          data: {
            name: field(values, 'name'), currencyCode: code, limitMinor: parseMinor(field(values, 'amount'), code),
            categoryId: field(values, 'category') || null,
            startEpochDay: period.start, endExclusiveEpochDay: period.end,
          },
        });
      }}
    >
      {irregular && <p>This historical budget will use a calendar month if you save changes.</p>}
      <label>Name<input name="name" defaultValue={existing?.name} maxLength={100} required /></label>
      <label>Month<input type="month" name="month" defaultValue={initialMonth} required /></label>
      <div className="form-columns">
        <label>Currency<input name="currency" maxLength={3} defaultValue={existing?.currencyCode ?? currency} required /></label>
        <label>Limit<input name="amount" inputMode="decimal" defaultValue={existing && minorInput(existing.limitMinor, existing.currencyCode)} required /></label>
      </div>
      <label>Category<ExpenseCategories snapshot={cloud.snapshot} selected={existing?.categoryId} emptyLabel="Overall budget" /></label>
    </Editor>
  );
}

export function ExpenseEditor({ cloud, currency, current, close }: {
  cloud: CloudData;
  currency: string;
  current?: SyncedRecord<'entries'>;
  close: () => void;
}) {
  const existing = current?.data;
  const [code, setCode] = useState(existing?.currencyCode ?? currency);
  const accounts = recordsOf(cloud.snapshot, 'accounts').filter(({ id, data }) => (
    !id.startsWith('poros:budget:') && data.currencyCode === code.toUpperCase() &&
    (!data.archived || id === existing?.fromAccountId)
  ));
  const initialAccount = existing?.fromAccountId && !existing.fromAccountId.startsWith('poros:budget:')
    ? existing.fromAccountId : '';

  return (
    <Editor
      title={current ? 'Edit expense' : 'Add expense'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      remove={current && (() => cloud.save({
        kind: 'entries', id: current.id, action: 'delete', expectedRevision: current.revision,
      }))}
      submit={(values) => {
        const currency = currencyCode(field(values, 'currency'));
        const from = field(values, 'account');
        const now = new Date();
        return cloud.save({
          kind: 'entries', id: current?.id ?? crypto.randomUUID(), action: 'put',
          expectedRevision: current?.revision ?? null,
          data: {
            note: field(values, 'note'), amountMinor: parseMinor(field(values, 'amount'), currency),
            currencyCode: currency, kind: 'EXPENSE', occurredOnEpochDay: epochDay(field(values, 'date')),
            fromAccountId: from || budgetAccountId(currency), toAccountId: null,
            categoryId: field(values, 'category') || null,
            minuteOfDay: existing?.minuteOfDay ?? now.getHours() * 60 + now.getMinutes(),
          },
        });
      }}
    >
      <label>Note<input name="note" defaultValue={existing?.note} maxLength={8192} /></label>
      <div className="form-columns">
        <label>Currency<input name="currency" maxLength={3} value={code} onChange={(event) => setCode(event.target.value)} required /></label>
        <label>Amount<input name="amount" inputMode="decimal" defaultValue={existing && minorInput(existing.amountMinor, existing.currencyCode)} required /></label>
      </div>
      <label>Date<input type="date" name="date" defaultValue={existing ? dateInput(existing.occurredOnEpochDay) : localDate()} required /></label>
      <label>Account<select name="account" key={code} defaultValue={accounts.some(({ id }) => id === initialAccount) ? initialAccount : ''}>
        <option value="">Budget only</option>
        {accounts.map(({ id, data }) => <option key={id} value={id}>{data.name}</option>)}
      </select></label>
      <label>Category<ExpenseCategories snapshot={cloud.snapshot} selected={existing?.categoryId} emptyLabel="Uncategorized" /></label>
    </Editor>
  );
}
