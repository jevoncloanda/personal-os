import type { Session } from './client';

export function Account({
  session, busy, error, signOut,
}: { session: Session; busy: boolean; error: string; signOut: () => Promise<void> }) {
  return (
    <section className="panel account-panel" aria-labelledby="account-title">
      <h2 id="account-title">Poros Cloud</h2>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Checking session…</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>{session.user.email}</p>
        <button className="secondary-button" onClick={() => void signOut()} disabled={busy}>
          Sign out
        </button>
      </div>
    </section>
  );
}
