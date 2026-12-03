import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './client';
import { withSession, type Revalidate } from './sync';

const endpoint = '/calendar/subscription';
const options = [
  ['includeEvents', 'Events'],
  ['includeReminders', 'Reminders'],
  ['includeRenewals', 'Subscription renewals'],
] as const;
type Options = Record<typeof options[number][0], boolean>;
type Subscription = Options & { enabled: boolean; feedPath: string | null; feedOrigin?: string };

export function CalendarSettings({ sessionId, resume }: { sessionId: string; resume: Revalidate }) {
  const [status, setStatus] = useState<(Options & { enabled: boolean }) | null>(null);
  const [choices, setChoices] = useState<Options | null>(null);
  const [busy, setBusy] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const clipboard = useRef<string | null>(null);
  const lifetime = useRef<AbortController>(null);

  async function request(method = 'GET', suffix = '', body?: Options) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const result = await withSession(sessionId, resume, () => api<Subscription>(endpoint + suffix, {
        sessionId, method, body, signal,
      }));
      if (signal.aborted) return;
      const { feedPath, feedOrigin, enabled, ...settings } = result;
      clipboard.current = feedPath && feedOrigin ? new URL(feedPath, feedOrigin).href : null;
      setStatus({ ...settings, enabled });
      setChoices(settings);
      return true;
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof ApiError && failure.status === 404 && method === 'GET'
        ? 'Calendar integration is unavailable on this server.'
        : 'Could not update calendar integration. Try again.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void request();
    return () => {
      controller.abort();
      clipboard.current = null;
    };
  }, [sessionId, resume]);

  async function change(method: string, suffix = '', body?: Options) {
    if (!await request(method, suffix, body)) return;
    setFeedback(method === 'DELETE' ? 'Calendar subscription disabled.'
      : suffix ? 'A new URL is ready to copy.' : 'Calendar options saved.');
  }

  async function copy() {
    if (!clipboard.current) return;
    try {
      await navigator.clipboard.writeText(clipboard.current);
      setError('');
      setFeedback('Private calendar URL copied.');
    } catch {
      setError('Could not copy the URL. Check your clipboard permissions.');
    }
  }

  return (
    <section className="panel account-panel" aria-labelledby="calendar-settings-title">
      <div>
        <h2 id="calendar-settings-title">Calendar integration</h2>
        <p className="mt-1 text-muted">Anyone with the private URL can read the calendar records you include.</p>
      </div>
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {!status && (busy ? <p role="status">Loading calendar settings…</p>
        : <button className="secondary-button justify-self-start" onClick={() => void request()}>Try again</button>)}
      {status && choices && (
        <>
          <p>{status.enabled ? 'Subscription enabled' : 'Subscription disabled'}</p>
          <fieldset className="grid gap-2" disabled={busy}>
            <legend className="mb-2 font-medium">Include in calendar</legend>
            {options.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input type="checkbox" checked={choices[key]} onChange={(event) => {
                  setChoices({ ...choices, [key]: event.target.checked });
                }} />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button className="primary-button" disabled={busy || (status.enabled && options.every(([key]) => choices[key] === status[key]))}
              onClick={() => void change('PUT', '', choices)}>
              {status.enabled ? 'Save options' : 'Enable subscription'}
            </button>
            {status.enabled && (
              <>
                <button className="secondary-button" disabled={busy || !clipboard.current} onClick={() => void copy()}>
                  Copy private URL
                </button>
                <button className="secondary-button" disabled={busy} onClick={() => {
                  if (window.confirm('Regenerate the private URL? Existing calendar connections will need the new URL.')) {
                    void change('POST', '/regenerate');
                  }
                }}>Regenerate URL</button>
                <button className="secondary-button" disabled={busy} onClick={() => {
                  if (window.confirm('Disable this calendar subscription? Existing calendar connections will stop updating.')) {
                    void change('DELETE');
                  }
                }}>Disable subscription</button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
