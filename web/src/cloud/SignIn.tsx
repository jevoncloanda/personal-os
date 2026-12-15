import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { useSession } from './useSession';

export function SignIn({
  account,
  appearance,
  markSrc,
}: {
  account: ReturnType<typeof useSession>;
  appearance: ReactNode;
  markSrc: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    document.title = account.checking ? 'Poros' : 'Sign in · Poros';
  }, [account.checking]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const action = account.registration && submitter?.getAttribute('value') === 'register'
      ? 'register' : 'login';
    const password = event.currentTarget.elements.namedItem('password');
    if (password instanceof HTMLInputElement) password.value = '';
    setVisible(false);
    void account.signIn(action, {
      email: String(values.get('email')),
      password: String(values.get('password')),
      deviceName: 'Poros Web',
    });
  }

  return (
    <main className="auth-screen">
      <div className="auth-appearance">{appearance}</div>
      <section className="panel auth-panel" aria-label={account.checking ? 'Session status' : 'Sign in'}>
        <div className="auth-brand">
          <img src={markSrc} width="32" height="32" alt="" />
          <span>Poros</span>
          <span className="auth-brand-meta">WEB</span>
        </div>
        {account.checking ? (
          <p className="auth-status" role="status">Checking your session…</p>
        ) : (
          <>
            <h1>Sign in</h1>
            {account.error && (
              <p className="auth-error" role="alert">
                <AlertCircle aria-hidden="true" />
                <span>{account.error}</span>
              </p>
            )}
            {account.retryLogout ? (
              <button className="secondary-button" onClick={() => void account.signOut()} disabled={account.busy}>
                {account.busy ? 'Signing out…' : 'Retry sign-out'}
              </button>
            ) : (
              <form className="poros-form auth-form" onSubmit={submit} aria-busy={account.busy}>
                <label>
                  Email
                  <input name="email" type="email" autoComplete="username" maxLength={254} required />
                </label>
                <div className="auth-password">
                  <label>
                    Password
                    <input name="password" type={visible ? 'text' : 'password'}
                      autoComplete="current-password" maxLength={128} required />
                  </label>
                  <button className="icon-button" type="button"
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    onClick={() => setVisible(!visible)}>
                    {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </button>
                </div>
                <button className="primary-button" disabled={account.busy || !account.supported}>
                  {account.busy ? 'Signing in…' : 'Sign in'}
                </button>
                {account.registration && (
                  <button className="secondary-button" value="register" disabled={account.busy}>
                    Create DEV account
                  </button>
                )}
              </form>
            )}
          </>
        )}
      </section>
    </main>
  );
}
