import {
  BookOpen, CalendarDays, Cloud, CloudOff, LayoutDashboard, Moon, PanelLeftClose,
  PanelLeftOpen, Plus, RefreshCw, Settings, Sun, UserRound, Wallet,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Account } from './cloud/Account';
import type { Session } from './cloud/client';
import { SignIn } from './cloud/SignIn';
import { useSession } from './cloud/useSession';
import { useSync } from './cloud/useSync';
import { epochDay, formatDay, localDate } from './domain/dates';
import { LibraryPage } from './domain/LibraryPage';
import { ExpenseEditor, MoneyPage } from './domain/MoneyPage';
import { defaultCurrency } from './domain/money';
import { SchedulePage } from './domain/SchedulePage';
import { SubscriptionsPage } from './domain/SubscriptionsPage';
import { projectToday } from './today/project';
import { Today } from './today/Today';

const pages = [
  { id: 'today', label: 'Today', icon: LayoutDashboard },
  { id: 'money', label: 'Money', icon: Wallet },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'subscriptions', label: 'Subscriptions', icon: RefreshCw },
  { id: 'library', label: 'Library', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;

type Theme = 'dark' | 'light';
const themeKey = 'poros-appearance';

function readTheme(): Theme {
  try {
    return localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function currentPage() {
  return pages.find(({ id }) => location.hash === `#/${id}`) ?? pages[0];
}

export function App() {
  const account = useSession();
  const [theme, setTheme] = useState(readTheme);
  const alternateTheme = theme === 'dark' ? 'light' : 'dark';
  const ThemeIcon = theme === 'dark' ? Sun : Moon;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0d0e16' : '#faf8ff');

    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      // The active theme still works when the browser disallows storage.
    }
  }, [theme]);

  const appearance = (
    <button
      className="icon-button"
      aria-label={`Switch to ${alternateTheme} theme`}
      title={`Switch to ${alternateTheme} theme`}
      onClick={() => setTheme(alternateTheme)}
    >
      <ThemeIcon aria-hidden="true" />
    </button>
  );

  if (!account.session) return <SignIn account={account} appearance={appearance} />;
  return (
    <AppShell key={account.session.deviceId} account={account} session={account.session}
      theme={theme} setTheme={setTheme} appearance={appearance} />
  );
}

function AppShell({ account, session, theme, setTheme, appearance }: {
  account: ReturnType<typeof useSession>;
  session: Session;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  appearance: ReactNode;
}) {
  const [page, setPage] = useState(currentPage);
  const [collapsed, setCollapsed] = useState(false);
  const [currency, setCurrency] = useState(defaultCurrency);
  const [addingExpense, setAddingExpense] = useState(false);
  const main = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const cloud = useSync(session.deviceId, account.resume);
  const today = localDate();
  const StatusIcon = cloud.status === 'Needs attention' ? CloudOff
    : cloud.status === 'Synced' ? Cloud : RefreshCw;

  useEffect(() => {
    function navigate() {
      setPage(currentPage());
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    }

    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  useEffect(() => {
    document.title = `${page.label} · Poros`;
  }, [page.label]);

  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <button className="skip-link" onClick={() => main.current?.focus()}>
        Skip to content
      </button>

      <aside className="sidebar">
        <a className="brand" href="#/today" aria-label="Poros home">
          <img src="/poros-mark.png" width="32" height="32" alt="" />
          <span>Poros</span>
        </a>
        <nav className="primary-nav" id="primary-nav" aria-label="Main navigation">
          {pages.map(({ id, icon: Icon, label }) => (
            <a
              key={id}
              href={`#/${id}`}
              aria-current={page.id === id ? 'page' : undefined}
              aria-label={label}
              title={collapsed ? label : undefined}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </a>
          ))}
        </nav>
        <button
          className="sidebar-toggle"
          aria-controls="primary-nav"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          <span>Collapse sidebar</span>
        </button>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <span className="cloud-label">Poros Cloud</span>
          <div className="topbar-tools">
            <span className="sync-status">
              <StatusIcon aria-hidden="true" />
              <span>{cloud.status}</span>
            </span>
            <a className="account-status" href="#/settings">
              <UserRound aria-hidden="true" />
              <span>Account</span>
            </a>
            {appearance}
          </div>
        </header>

        <main className="page" ref={main} tabIndex={-1}>
          <header className="page-header">
            <div>
              <h1 ref={heading} tabIndex={-1}>{page.label}</h1>
              {page.id === 'today' && (
                <p><time dateTime={today}>
                  {formatDay(epochDay(today), {
                    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
                  })}
                </time></p>
              )}
            </div>
            {page.id === 'today' && (
              <button className="primary-button" onClick={() => setAddingExpense(true)}
                disabled={cloud.status !== 'Synced' || cloud.retryable}>
                <Plus aria-hidden="true" />
                Quick Add
              </button>
            )}
          </header>

          {(cloud.notice || cloud.status === 'Needs attention') && (
            <div className="panel sync-notice" role="status">
              <p>{cloud.notice || (cloud.hasSnapshot
                ? 'Could not refresh cloud records.' : 'Could not load your records.')}</p>
              {cloud.retryable ? (
                <button className="secondary-button" onClick={() => void cloud.retry()}>Retry save</button>
              ) : cloud.status === 'Needs attention' && (
                <button className="secondary-button" onClick={() => void cloud.refresh()}>Retry sync</button>
              )}
            </div>
          )}
          {page.id !== 'settings' && cloud.status === 'Loading' && (
            <p role="status">Loading your records…</p>
          )}
          {page.id === 'today' && cloud.hasSnapshot && (
            <Today data={projectToday(cloud.snapshot, currency, today)} />
          )}
          {page.id === 'money' && cloud.hasSnapshot && (
            <MoneyPage cloud={cloud} currency={currency} setCurrency={setCurrency}
              addExpense={() => setAddingExpense(true)} />
          )}
          {page.id === 'schedule' && cloud.hasSnapshot && <SchedulePage cloud={cloud} />}
          {page.id === 'subscriptions' && cloud.hasSnapshot && <SubscriptionsPage cloud={cloud} currency={currency} />}
          {page.id === 'library' && cloud.hasSnapshot && <LibraryPage cloud={cloud} />}
          {page.id === 'settings' && (
            <div className="settings-stack">
              <Account session={session} busy={account.busy} error={account.error} signOut={account.signOut} />
              <section className="panel preferences" aria-labelledby="appearance-title">
                <div>
                  <h2 id="appearance-title">Appearance</h2>
                  <p>Saved in this browser.</p>
                </div>
                <div className="theme-options" role="group" aria-label="Theme">
                  {(['light', 'dark'] as const).map((option) => (
                    <button
                      key={option}
                      aria-pressed={theme === option}
                      onClick={() => setTheme(option)}
                    >
                      {option === 'light' ? 'Light' : 'Dark'}
                    </button>
                  ))}
                </div>
              </section>
            </div>
          )}
        </main>
      </div>

      {addingExpense && <ExpenseEditor cloud={cloud} currency={currency} close={() => setAddingExpense(false)} />}
    </div>
  );
}
