export interface Session {
  user: { id: string; email: string };
  deviceId: string;
}

export interface Credentials {
  email: string;
  password: string;
  deviceName: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

export async function api<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    sessionId?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers = new Headers({ 'X-Poros-Browser': '1' });
  if (options.sessionId) headers.set('X-Poros-Session', options.sessionId);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');

  const response = await fetch(`/api/v1${path}`, {
    method: options.method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.error ?? 'Poros Cloud is unavailable');
  }
  return response.status === 204 ? undefined as T : response.json();
}

export function unauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401;
}

const lockName = 'poros-browser-session';
const uncertainRefresh = 'poros-refresh-unconfirmed';
const logoutPending = 'poros-logout-pending';

export function browserSupported() {
  return Boolean(navigator.locks && window.BroadcastChannel);
}

export function withSessionLock<T>(run: () => Promise<T>) {
  return navigator.locks.request(lockName, run);
}

export async function probeSession() {
  try {
    return await api<Session>('/auth/browser/session');
  } catch (error) {
    if (unauthorized(error)) return null;
    throw error;
  }
}

// The lock covers the probe and rotation. The non-secret marker prevents retry
// with a potentially consumed credential after an interrupted response or reload.
export function resumeSession(expected?: string) {
  return withSessionLock(async () => {
    if (localStorage.getItem(logoutPending)) return null;
    const current = await probeSession();
    if (current) {
      localStorage.removeItem(uncertainRefresh);
      return current;
    }
    if (localStorage.getItem(uncertainRefresh)) return null;

    localStorage.setItem(uncertainRefresh, '1');
    try {
      await api('/auth/browser/refresh', { method: 'POST', sessionId: expected });
      const renewed = await probeSession();
      if (renewed) localStorage.removeItem(uncertainRefresh);
      return renewed;
    } catch (error) {
      if (unauthorized(error)) {
        localStorage.removeItem(uncertainRefresh);
        return null;
      }
      throw error;
    }
  });
}

export function startSession(action: 'login' | 'register', credentials: Credentials) {
  return withSessionLock(async () => {
    const pendingDevice = localStorage.getItem(logoutPending);
    const current = await probeSession();
    if (pendingDevice || current) {
      await revoke(pendingDevice ?? current!.deviceId);
    }
    const { deviceId } = await api<{ deviceId: string }>(`/auth/${action}`, {
      method: 'POST',
      body: credentials,
    });
    const session = await probeSession();
    if (!session || session.deviceId !== deviceId) throw new Error('Browser session could not be verified');
    localStorage.removeItem(uncertainRefresh);
    return session;
  });
}

async function revoke(deviceId: string) {
  localStorage.setItem(logoutPending, deviceId);
  try {
    await api('/auth/browser/logout', { method: 'POST', sessionId: deviceId });
  } catch (error) {
    if (!unauthorized(error)) throw error;
    const current = await probeSession();
    if (current?.deviceId === deviceId) throw error;
  }
  localStorage.removeItem(logoutPending);
  localStorage.removeItem(uncertainRefresh);
}

export function endSession(deviceId: string, pending: () => void) {
  return withSessionLock(async () => {
    localStorage.setItem(logoutPending, deviceId);
    pending();
    await revoke(deviceId);
  });
}
