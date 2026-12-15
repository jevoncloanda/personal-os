import {
  AlertTriangle, ArrowUpRight, Bell, BookOpen, CalendarDays, CalendarRange, CircleCheck,
  ReceiptText, RefreshCw, Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { categorySpending } from '../domain/money';
import type { ScheduleItem } from '../domain/schedule';
import { SpendingBreakdown } from '../domain/SpendingBreakdown';

export interface TodayData {
  budget: {
    month: string; remaining: string; spent: string; limit: string; currency: string; percent: number;
    over: boolean; dailyAverage: string; daysLeft: number;
  } | null;
  currency: string;
  categoryTotals: ReturnType<typeof categorySpending>;
  expenses: { id: string; title: string; category?: string; date: string; amount: string }[];
  todayItems: { id: string; kind: string; title: string; detail: string; reminder?: ScheduleItem }[];
  upcoming: { id: string; date: string; day: string; month: string; title: string; detail: string }[];
  renewals: { id: string; title: string; detail: string; amount: string }[];
  enjoying: { id: string; title: string; detail: string; progress: string }[];
}

function PanelHeading({
  id,
  title,
  icon: Icon,
  children,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <header className="panel-heading">
      <h2 id={id}><Icon aria-hidden="true" />{title}</h2>
      {children}
    </header>
  );
}

function SectionLink({ to, children }: { to: string; children: string }) {
  return (
    <a className="section-link" href={`#/${to}`}>
      {children}
      <ArrowUpRight aria-hidden="true" />
    </a>
  );
}

export function Today({ data, completeReminder }: {
  data: TodayData;
  completeReminder?: (item: ScheduleItem) => void;
}) {
  const { budget, expenses, todayItems, upcoming, renewals, enjoying } = data;
  const budgetState = !budget ? 'ok' : budget.over ? 'over' : budget.percent >= 85 ? 'warn' : 'ok';

  return (
    <div className="today-grid">
      <div className="today-column">
        <section className="panel budget-panel" aria-labelledby="budget-title">
          <PanelHeading id="budget-title" title="Monthly budget" icon={Wallet}>
            {budget && <span className="panel-caption">{budget.month}</span>}
          </PanelHeading>
          {budget ? <>
          <div className="budget-total" data-over={budget.over}>
            <div className="budget-status-row">
              <p>{budget.over ? 'Over budget' : 'Remaining budget'}</p>
              <span className="budget-badge" data-state={budgetState}>
                {budget.over && <AlertTriangle aria-hidden="true" size={12} />}
                {budget.over ? 'Over limit' : budget.percent >= 85 ? 'Near limit' : 'On track'}
              </span>
            </div>
            <strong>{budget.remaining}</strong>
          </div>
          <div className="budget-track" data-state={budgetState}>
            <div className="budget-labels">
              <span>{budget.percent}% used</span>
              <span>{budget.currency}</span>
            </div>
            <progress aria-label="Monthly budget used" value={Math.min(budget.percent, 100)} max={100} />
          </div>
          <dl className="budget-details budget-metrics">
            <div>
              <dt>Spent</dt>
              <dd>{budget.spent}</dd>
            </div>
            <div>
              <dt>Budget limit</dt>
              <dd>{budget.limit}</dd>
            </div>
            <div>
              <dt>Daily average</dt>
              <dd>{budget.dailyAverage}</dd>
            </div>
            <div>
              <dt>Days left</dt>
              <dd>{budget.daysLeft}</dd>
            </div>
          </dl>
          </> : <p className="domain-empty">No monthly budget in the selected currency. <SectionLink to="money">Open Money</SectionLink></p>}
          {data.categoryTotals.length > 0 && (
            <div className="today-category-summary">
              <div className="flex flex-wrap justify-between gap-2">
                <h3>Top categories this month</h3><SectionLink to="money">All spending</SectionLink>
              </div>
              <SpendingBreakdown rows={data.categoryTotals} currency={data.currency} />
            </div>
          )}
        </section>

        <section className="panel expenses-panel" aria-labelledby="expense-title">
          <PanelHeading id="expense-title" title="Recent expenses" icon={ReceiptText}>
            <SectionLink to="money">Money</SectionLink>
          </PanelHeading>
          {expenses.length === 0 ? <p className="domain-empty">No recent expenses.</p> : <table className="expenses-table">
            <thead>
              <tr>
                <th scope="col">Expense</th>
                <th scope="col">Date</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((expense) => (
                <tr key={expense.id}>
                  <th scope="row">{expense.title}<span>{expense.category}</span></th>
                  <td>{expense.date}</td>
                  <td>{expense.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>}
        </section>

        <section className="panel enjoying-panel" aria-labelledby="enjoying-title">
          <PanelHeading id="enjoying-title" title="Currently enjoying" icon={BookOpen}>
            <SectionLink to="library">Library</SectionLink>
          </PanelHeading>
          {enjoying.length === 0 ? (
            <p className="domain-empty">Nothing currently active in your library.</p>
          ) : (
            <ul className="event-list">
              {enjoying.map((item) => (
                <li key={item.id}>
                  <div className="row-details">
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                  {item.progress && <span className="library-progress-chip">{item.progress}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="today-column">
        <section className="panel dated-panel" aria-labelledby="today-title">
          <PanelHeading id="today-title" title="Today's agenda" icon={CalendarDays}>
            <SectionLink to="schedule">Schedule</SectionLink>
          </PanelHeading>
          {todayItems.length === 0 ? (
            <p className="domain-empty">No events or reminders today.</p>
          ) : (
            <ul className="event-list">
              {todayItems.map((item) => {
                const Icon = item.kind === 'Event' ? CalendarDays : Bell;

                return (
                  <li key={item.id}>
                    <span className="row-icon" data-kind={item.kind}><Icon aria-hidden="true" /></span>
                    <div className="row-details">
                      <strong>{item.title}</strong>
                      <span>{item.kind} · {item.detail}</span>
                    </div>
                    {item.reminder && (
                      <button className="icon-button ms-auto" disabled={!completeReminder}
                        aria-label={`Complete ${item.title}`} title="Complete reminder"
                        onClick={() => completeReminder?.(item.reminder!)}>
                        <CircleCheck aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel upcoming-panel" aria-labelledby="upcoming-title">
          <PanelHeading id="upcoming-title" title="Upcoming schedule" icon={CalendarRange}>
            <SectionLink to="schedule">Schedule</SectionLink>
          </PanelHeading>
          {upcoming.length === 0 ? (
            <p className="domain-empty">Nothing scheduled in the next seven days.</p>
          ) : (
            <ul className="event-list">
              {upcoming.map((item) => (
                <li key={item.id}>
                  <time className="date-tile" dateTime={item.date}>
                    <strong>{item.day}</strong><span>{item.month}</span>
                  </time>
                  <div className="row-details">
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel renewal-panel" aria-labelledby="renewal-title">
          <PanelHeading id="renewal-title" title="Upcoming renewals" icon={RefreshCw}>
            <SectionLink to="subscriptions">Plans</SectionLink>
          </PanelHeading>
          {renewals.length === 0 ? (
            <p className="domain-empty">No renewals due in the next seven days.</p>
          ) : (
            <ul className="event-list">
              {renewals.map((item) => (
                <li key={item.id}>
                  <div className="row-details">
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                  <span className="renewal-amount">{item.amount}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
