import {
  BookOpen, CalendarDays, Cloud, CloudOff, LayoutDashboard, Moon, PanelLeftClose,
  PanelLeftOpen, Plus, RefreshCw, Settings, Sun, UserRound, Wallet,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from './cloud/client';
import { SettingsPage, type Theme } from './cloud/SettingsPage';
import { SignIn } from './cloud/SignIn';
import { useSession } from './cloud/useSession';
import { useSync } from './cloud/useSync';
import { epochDay, formatDay, localDate } from './domain/dates';
import { LibraryPage } from './domain/LibraryPage';
import { ExpenseEditor, MoneyPage } from './domain/MoneyPage';
import { defaultCurrency } from './domain/money';
import { SchedulePage } from './domain/SchedulePage';
import { toggleReminder } from './domain/schedule';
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

const themeKey = 'poros-appearance';
const darkQuery = '(prefers-color-scheme: dark)';

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

function currentPage() {
  return pages.find(({ id }) => location.hash === `#/${id}`) ?? pages[0];
}

export function App() {
  const account = useSession();
  const [theme, setTheme] = useState(readTheme);
  const [systemDark, setSystemDark] = useState(() => matchMedia(darkQuery).matches);
  const palette = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const alternateTheme = palette === 'dark' ? 'light' : 'dark';
  const ThemeIcon = palette === 'dark' ? Sun : Moon;

  useEffect(() => {
    const preference = matchMedia(darkQuery);
    const update = () => setSystemDark(preference.matches);
    preference.addEventListener('change', update);
    update();
    return () => preference.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = palette;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', palette === 'dark' ? '#0A0A0B' : '#F5F5F3');

    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      // The active theme still works when the browser disallows storage.
    }
  }, [theme, palette]);

  const markSrc = palette === 'dark' ? '/poros-mark-dark.svg' : '/poros-mark-light.svg';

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

  if (!account.session) return <SignIn account={account} appearance={appearance} markSrc={markSrc} />;
  return (
    <AppShell key={account.session.deviceId} account={account} session={account.session}
      theme={theme} setTheme={setTheme} appearance={appearance} markSrc={markSrc} />
  );
}

function AppShell({ account, session, theme, setTheme, appearance, markSrc }: {
  account: ReturnType<typeof useSession>;
  session: Session;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  appearance: ReactNode;
  markSrc: string;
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
  const syncDotState = cloud.status === 'Needs attention' ? 'error'
    : cloud.status === 'Synced' ? 'synced' : 'syncing';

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
          <img src={markSrc} width="28" height="28" alt="" />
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
          <span className="cloud-label">
            <span className="status-dot" data-state={syncDotState} aria-hidden="true" />
            Poros Cloud
          </span>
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

        <main className="page" data-page={page.id} ref={main} tabIndex={-1}>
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
                aria-label="Quick Add expense"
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
            <Today data={projectToday(cloud.snapshot, currency, today)}
              completeReminder={cloud.status === 'Synced' && !cloud.retryable
                ? (item) => { void toggleReminder(cloud, item); } : undefined} />
          )}
          {page.id === 'money' && cloud.hasSnapshot && (
            <MoneyPage cloud={cloud} currency={currency} setCurrency={setCurrency}
              addExpense={() => setAddingExpense(true)} />
          )}
          {page.id === 'schedule' && cloud.hasSnapshot && <SchedulePage cloud={cloud} />}
          {page.id === 'subscriptions' && cloud.hasSnapshot && <SubscriptionsPage cloud={cloud} currency={currency} />}
          {page.id === 'library' && cloud.hasSnapshot && <LibraryPage cloud={cloud} />}
          {page.id === 'settings' && (
            <SettingsPage session={session} cloud={cloud} resume={account.resume} theme={theme}
              setTheme={setTheme} busy={account.busy} error={account.error} signOut={account.signOut}
              markSrc={markSrc} />
          )}
        </main>
      </div>

      {addingExpense && <ExpenseEditor cloud={cloud} currency={currency} close={() => setAddingExpense(false)} />}
    </div>
  );
}
