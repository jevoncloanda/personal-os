import { useState } from 'react';
import { recordsOf, type SyncedRecord } from '../cloud/sync';
import type { CloudData } from '../cloud/useSync';
import { dateInput, epochDay, formatDay, localDate } from './dates';
import { Editor, field } from './Editor';
import { budgetAccountId, currencyCode, minorInput, money, parseMinor } from './money';
import { ExpenseCategories } from './MoneyPage';
import { readRecurrence } from './schedule';
import { RecurrenceFields } from './SchedulePage';
import { nextUnpaid, unpaidRenewals } from './subscriptions';

type Plan = SyncedRecord<'subscriptions'>;
type Payment = SyncedRecord<'subscriptionPayments'>;
type Expense = SyncedRecord<'entries'>;
type PaymentContext = { plan: Plan; day: number; payment?: Payment; expense?: Expense };

export function SubscriptionsPage({ cloud, currency }: { cloud: CloudData; currency: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('active');
  const [editor, setEditor] = useState<Plan | 'new' | null>(null);
  const [payment, setPayment] = useState<PaymentContext | null>(null);
  const allPlans = recordsOf(cloud.snapshot, 'subscriptions');
  const plans = allPlans.filter(({ data }) => (
    (filter === 'all' || data.active === (filter === 'active')) &&
    data.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  )).sort((a, b) => a.data.name.localeCompare(b.data.name));
  const due = epochDay(localDate());
  const renewals = unpaidRenewals(cloud.snapshot, due, due + 31).slice(0, 20);
  const history = recordsOf(cloud.snapshot, 'subscriptionPayments').sort((a, b) => b.data.dueEpochDay - a.data.dueEpochDay);
  const entries = new Map(recordsOf(cloud.snapshot, 'entries').map((item) => [item.id, item]));
  const blocked = cloud.status !== 'Synced' || cloud.retryable;

  return (
    <div className="domain-stack">
      <div className="domain-toolbar">
        <label>Search<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Plans<select aria-label="Plans" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </select></label>
        <button className="primary-button ms-auto" onClick={() => setEditor('new')} disabled={blocked}>New plan</button>
      </div>
      <section className="panel domain-list">
        <header className="domain-heading"><h2>Plans</h2></header>
        {!plans.length && <p className="domain-empty">No matching plans.</p>}
        <ul>{plans.map((plan) => {
          const day = nextUnpaid(cloud.snapshot, plan);
          return (
            <li key={plan.id} className="domain-row">
              <div>
                <strong>{plan.data.name}</strong>
                <p>{money(plan.data.amountMinor, plan.data.currencyCode)} · {
                  plan.data.active && day !== undefined ? `Due ${formatDay(day)}` : 'Inactive'
                }</p>
              </div>
              {plan.data.active && day !== undefined && (
                <button className="secondary-button" disabled={blocked}
                  onClick={() => setPayment({ plan, day })}>Record payment</button>
              )}
              <button className="secondary-button" disabled={blocked} aria-label={`Edit ${plan.data.name}`}
                onClick={() => setEditor(plan)}>Edit</button>
            </li>
          );
        })}</ul>
      </section>
      <section className="panel domain-list">
        <header className="domain-heading"><h2>Renewals in the next 30 days</h2></header>
        {!renewals.length && <p className="domain-empty">No upcoming renewals.</p>}
        <ul>{renewals.map(({ plan, day }) => (
          <li key={`${plan.id}:${day}`} className="domain-row">
            <div><strong>{plan.data.name}</strong><p>{formatDay(day)}</p></div>
            <span className="domain-number">{money(plan.data.amountMinor, plan.data.currencyCode)}</span>
            <button className="secondary-button" disabled={blocked}
              onClick={() => setPayment({ plan, day })}>Record payment</button>
          </li>
        ))}</ul>
      </section>
      <section className="panel domain-list">
        <header className="domain-heading"><h2>Payment history</h2></header>
        {!history.length && <p className="domain-empty">No payments recorded.</p>}
        <ul>{history.map((item) => {
          const plan = allPlans.find((candidate) => candidate.id === item.data.subscriptionId);
          const expense = entries.get(item.data.entryId);
          if (!plan || !expense) return null;
          return (
            <li key={item.id} className="domain-row">
              <div><strong>{plan.data.name}</strong><p>Due {formatDay(item.data.dueEpochDay)} · Paid {formatDay(expense.data.occurredOnEpochDay)}</p></div>
              <span className="domain-number">{money(expense.data.amountMinor, expense.data.currencyCode)}</span>
              <button className="secondary-button" disabled={blocked}
                onClick={() => setPayment({ plan, day: item.data.dueEpochDay, payment: item, expense })}>Edit payment</button>
            </li>
          );
        })}</ul>
      </section>
      {editor && <PlanEditor cloud={cloud} currency={currency} current={editor === 'new' ? undefined : editor} close={() => setEditor(null)} />}
      {payment && <PaymentEditor cloud={cloud} context={payment} close={() => setPayment(null)} />}
    </div>
  );
}

function PlanEditor({ cloud, currency, current, close }: {
  cloud: CloudData; currency: string; current?: Plan; close: () => void;
}) {
  const plan = current?.data;
  const [code, setCode] = useState(plan?.currencyCode ?? currency);
  const accounts = recordsOf(cloud.snapshot, 'accounts').filter(({ id, data }) => (
    !id.startsWith('poros:budget:') && data.currencyCode === code.toUpperCase() &&
    (!data.archived || id === plan?.accountId)
  ));
  return (
    <Editor
      title={plan ? 'Edit plan' : 'New plan'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      submit={(values) => {
        const currencyCodeValue = currencyCode(field(values, 'currency'));
        const nextDueEpochDay = epochDay(field(values, 'due'));
        return cloud.save({
          kind: 'subscriptions', id: current?.id ?? crypto.randomUUID(), action: 'put',
          expectedRevision: current?.revision ?? null,
          data: {
            name: field(values, 'name'), amountMinor: parseMinor(field(values, 'amount'), currencyCodeValue),
            currencyCode: currencyCodeValue, nextDueEpochDay, active: field(values, 'active') === 'on',
            recurrence: readRecurrence(values, nextDueEpochDay, plan?.recurrence, plan?.nextDueEpochDay),
            description: field(values, 'description'), notes: field(values, 'notes'),
            categoryId: field(values, 'category') || null, accountId: field(values, 'account') || null,
          },
        });
      }}
    >
      <label>Name<input name="name" defaultValue={plan?.name} maxLength={8192} required /></label>
      <div className="form-columns">
        <label>Currency<input name="currency" maxLength={3} value={code} onChange={(event) => setCode(event.target.value)} required /></label>
        <label>Amount<input name="amount" inputMode="decimal" defaultValue={plan && minorInput(plan.amountMinor, plan.currencyCode)} required /></label>
      </div>
      <label>Next renewal<input type="date" name="due" defaultValue={plan ? dateInput(plan.nextDueEpochDay) : localDate()} required /></label>
      <RecurrenceFields current={plan?.recurrence} />
      <label className="checkbox-field"><input name="active" type="checkbox" defaultChecked={plan?.active ?? true} /> Active plan</label>
      <label>Default account<select name="account" key={code} defaultValue={accounts.some(({ id }) => id === plan?.accountId) ? plan?.accountId ?? '' : ''}>
        <option value="">Budget only when recording</option>
        {accounts.map(({ id, data }) => <option key={id} value={id}>{data.name}</option>)}
      </select></label>
      <label>Default category<ExpenseCategories snapshot={cloud.snapshot} selected={plan?.categoryId} emptyLabel="Uncategorized" /></label>
      <label>Description<textarea name="description" defaultValue={plan?.description} maxLength={8192} /></label>
      <label>Notes<textarea name="notes" defaultValue={plan?.notes} maxLength={8192} /></label>
    </Editor>
  );
}

function PaymentEditor({ cloud, context, close }: {
  cloud: CloudData; context: PaymentContext; close: () => void;
}) {
  const { plan, payment, expense, day } = context;
  const { currencyCode, amountMinor } = plan.data;
  const existing = expense?.data;
  const selectedAccount = existing?.fromAccountId ?? plan.data.accountId;
  const categories = recordsOf(cloud.snapshot, 'categories');
  const defaultCategory = existing ? existing.categoryId
    : categories.find(({ id, data }) => id === plan.data.categoryId && !data.archived)?.id;
  const accounts = recordsOf(cloud.snapshot, 'accounts').filter(({ id, data }) => (
    !id.startsWith('poros:budget:') && data.currencyCode === currencyCode &&
    (!data.archived || id === existing?.fromAccountId)
  ));
  return (
    <Editor
      title={payment ? 'Edit payment' : 'Record payment'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      removeLabel="Undo payment"
      remove={payment && expense && (() => cloud.save({
        kind: 'subscriptionPayments', id: payment.id, action: 'undo',
        expectedRevision: payment.revision, expectedEntryRevision: expense.revision,
        expectedSubscriptionRevision: plan.revision,
      }))}
      submit={(values) => {
        const now = new Date();
        const entry = {
          kind: 'EXPENSE' as const, note: field(values, 'note'), currencyCode,
          amountMinor: parseMinor(field(values, 'amount'), currencyCode),
          occurredOnEpochDay: epochDay(field(values, 'date')),
          minuteOfDay: existing?.minuteOfDay ?? now.getHours() * 60 + now.getMinutes(),
          fromAccountId: field(values, 'account') || budgetAccountId(currencyCode),
          toAccountId: null, categoryId: field(values, 'category') || null,
        };
        if (payment && expense) {
          return cloud.save({
            kind: 'subscriptionPayments', id: payment.id, action: 'correct',
            expectedRevision: payment.revision, expectedEntryRevision: expense.revision, expense: entry,
          });
        }
        return cloud.save({
          kind: 'subscriptionPayments', id: crypto.randomUUID(), action: 'record',
          expectedSubscriptionRevision: plan.revision, expense: entry,
          data: { subscriptionId: plan.id, dueEpochDay: day, entryId: crypto.randomUUID() },
        });
      }}
    >
      <p>{plan.data.name} · Due {formatDay(day)}</p>
      <label>Amount ({currencyCode})<input name="amount" inputMode="decimal"
        defaultValue={minorInput(existing?.amountMinor ?? amountMinor, currencyCode)} required /></label>
      <label>Payment date<input name="date" type="date"
        defaultValue={existing ? dateInput(existing.occurredOnEpochDay) : localDate()} required /></label>
      <label>Account<select name="account" defaultValue={accounts.some(({ id }) => id === selectedAccount) ? selectedAccount ?? '' : ''}>
        <option value="">Budget only</option>
        {accounts.map(({ id, data }) => <option key={id} value={id}>{data.name}</option>)}
      </select></label>
      <label>Category<ExpenseCategories snapshot={cloud.snapshot} selected={defaultCategory} emptyLabel="Uncategorized" /></label>
      <label>Note<input name="note" defaultValue={existing?.note ?? plan.data.name} maxLength={8192} /></label>
    </Editor>
  );
}
