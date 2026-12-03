import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api, ApiError, browserSupported, endSession, resumeSession, startSession,
  type Credentials, type Session,
} from './client';

const channelName = 'poros-session-changes';

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [registration, setRegistration] = useState(false);
  const channel = useRef<BroadcastChannel>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const logoutDevice = useRef<string>(null);

  const resume = useCallback(async (expected?: string, clear = false) => {
    if (pending.current) return null;
    if (!browserSupported()) {
      setError('This browser does not support coordinated Poros sessions.');
      setBusy(false);
      setChecking(false);
      return null;
    }
    const attempt = ++generation.current;
    if (clear) {
      setSession(null);
      setChecking(true);
    }
    setBusy(true);
    try {
      const current = await resumeSession(expected);
      if (attempt !== generation.current) return null;
      setSession(current);
      setError('');
      return current;
    } catch {
      if (attempt !== generation.current) return null;
      setSession(null);
      setError('Could not verify the session. Check your connection and try again.');
      return null;
    } finally {
      if (attempt === generation.current) {
        setBusy(false);
        setChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!browserSupported()) {
      void resume();
      return;
    }
    const bus = new BroadcastChannel(channelName);
    channel.current = bus;

    const onFocus = () => void resume();
    const onMessage = () => void resume(undefined, true);
    bus.addEventListener('message', onMessage);
    window.addEventListener('focus', onFocus);
    void resume();
    const controller = new AbortController();
    if (import.meta.env.DEV) {
      void api<{ registrationAllowed: boolean }>('/auth/capabilities', { signal: controller.signal })
        .then((result) => setRegistration(result.registrationAllowed))
        .catch(() => undefined);
    }

    return () => {
      ++generation.current;
      window.removeEventListener('focus', onFocus);
      channel.current = null;
      bus.close();
      controller.abort();
    };
  }, [resume]);

  async function signIn(action: 'login' | 'register', credentials: Credentials) {
    if (!browserSupported() || pending.current) return;
    ++generation.current;
    pending.current = true;
    setBusy(true);
    setSession(null);
    setError('');

    try {
      setSession(await startSession(action, credentials));
      logoutDevice.current = null;
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        setError('Email or password is incorrect.');
      } else if (failure instanceof ApiError && failure.status === 429) {
        setError('Too many attempts. Wait a minute and try again.');
      } else {
        setError('Could not sign in. Check your connection and try again.');
      }
    } finally {
      pending.current = false;
      setBusy(false);
      channel.current?.postMessage('session-changed');
    }
  }

  async function signOut() {
    const deviceId = session?.deviceId ?? logoutDevice.current;
    if (!deviceId || pending.current) return;
    ++generation.current;
    pending.current = true;
    logoutDevice.current = deviceId;
    setSession(null);
    setBusy(true);
    setError('');

    try {
      await endSession(deviceId, () => channel.current?.postMessage('session-changed'));
      logoutDevice.current = null;
    } catch {
      setError('Sign-out could not be confirmed. Reconnect and retry.');
    } finally {
      pending.current = false;
      setBusy(false);
      channel.current?.postMessage('session-changed');
    }
  }

  return {
    session, checking, busy, error, registration, resume, signIn, signOut,
    supported: browserSupported(), retryLogout: !!logoutDevice.current,
  };
}
