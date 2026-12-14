import { createHash, createHmac, randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { uuidPattern } from '../auth/tokens.js';
import type { GoogleCalendarConfig } from '../config.js';

const scope = 'https://www.googleapis.com/auth/calendar.events';
const audience = 'poros-google-calendar';
const uuid = new RegExp(uuidPattern);

export class GoogleApiError extends Error {
  constructor(readonly status: number, operation: string) {
    super(`Google Calendar ${operation} failed (HTTP ${status})`);
  }
}

type GoogleDate = { date?: string | null; dateTime?: string | null; timeZone?: string | null };

function patchDate(value?: GoogleDate): GoogleDate | undefined {
  if (!value) return value;
  return value.date
    ? { date: value.date, dateTime: null, timeZone: null }
    : { date: null, dateTime: value.dateTime, timeZone: value.timeZone ?? null };
}

export type GoogleEvent = {
  id: string;
  etag?: string;
  updated?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleDate;
  end?: GoogleDate;
  recurrence?: string[];
  recurringEventId?: string;
  eventType?: string;
  extendedProperties?: { private?: Record<string, string> };
};

type EventPage = { items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string };

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
};

export function createGoogleClient(
  config: GoogleCalendarConfig,
  signingKey: Buffer,
  request = fetch,
) {
  const verifier = (state: string) => createHmac('sha256', signingKey)
    .update('google-calendar-pkce:' + state).digest('base64url');

  async function send<T>(url: string | URL, operation: string, init: RequestInit) {
    const response = await request(url, {
      ...init, signal: AbortSignal.timeout(10_000), redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new GoogleApiError(response.status, operation);
    }
    return response.status === 204 ? undefined as T : await response.json() as T;
  }

  async function token(grant: Record<string, string>) {
    const data = await send<TokenResponse>('https://oauth2.googleapis.com/token', 'token request', {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...grant }),
    });
    if (!data?.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0 ||
        (data.scope && !data.scope.split(' ').includes(scope))) {
      throw new Error('Google did not grant Calendar events access');
    }
    return data;
  }

  function events(accessToken: string, calendarId: string) {
    const base = 'https://www.googleapis.com/calendar/v3/calendars/' +
      encodeURIComponent(calendarId) + '/events';
    const authorization = 'Bearer ' + accessToken;
    const url = (id: string) => base + '/' + encodeURIComponent(id);
    const body = (event: Partial<GoogleEvent>, etag?: string) => ({
      headers: {
        authorization,
        'content-type': 'application/json',
        ...(etag && { 'if-match': etag }),
      },
      body: JSON.stringify(event),
    });
    return {
      list: (query: URLSearchParams) =>
        send<EventPage>(base + '?' + query, 'list', { headers: { authorization } }),
      get: (id: string) => send<GoogleEvent>(url(id), 'get', { headers: { authorization } }),
      insert: (event: Partial<GoogleEvent>) =>
        send<GoogleEvent>(base, 'insert', { method: 'POST', ...body(event) }),
      patch: (id: string, event: Partial<GoogleEvent>, etag?: string) =>
        send<GoogleEvent>(url(id), 'update', {
          method: 'PATCH',
          ...body({
            ...event,
            ...(event.start && { start: patchDate(event.start) }),
            ...(event.end && { end: patchDate(event.end) }),
          }, etag),
        }),
      delete: (id: string, etag?: string) => send<void>(url(id), 'delete', {
        method: 'DELETE', headers: { authorization, ...(etag && { 'if-match': etag }) },
      }),
    };
  }

  return {
    async authorizationUrl(userId: string, sessionId: string) {
      const state = await new SignJWT({ sid: sessionId }).setSubject(userId)
        .setProtectedHeader({ alg: 'HS256', typ: 'google-calendar-state+jwt' })
        .setAudience(audience).setJti(randomUUID()).setExpirationTime('10m').sign(signingKey);
      const query = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: 'openid ' + scope,
        access_type: 'offline',
        prompt: 'consent',
        response_type: 'code',
        state,
        code_challenge: createHash('sha256').update(verifier(state)).digest('base64url'),
        code_challenge_method: 'S256',
      });
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + query;
    },
    async verifyState(state: string) {
      const { payload } = await jwtVerify(state, signingKey, {
        audience, algorithms: ['HS256'], typ: 'google-calendar-state+jwt',
        requiredClaims: ['sub', 'sid', 'exp', 'jti'],
      });
      if (!uuid.test(payload.sub ?? '') || typeof payload.sid !== 'string' || !uuid.test(payload.sid)) {
        throw new Error('Invalid Google OAuth state');
      }
      return { userId: payload.sub!, sessionId: payload.sid };
    },
    exchange: (code: string, state: string) => token({
      grant_type: 'authorization_code', code, redirect_uri: config.redirectUri,
      code_verifier: verifier(state),
    }),
    refresh: (refreshToken: string) => token({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    async account(accessToken: string) {
      const data = await send<{ sub?: string }>(
        'https://openidconnect.googleapis.com/v1/userinfo', 'account lookup',
        { headers: { authorization: 'Bearer ' + accessToken } },
      );
      if (!data.sub) throw new Error('Google account identity unavailable');
      return data.sub;
    },
    events,
  };
}

export type GoogleClient = ReturnType<typeof createGoogleClient>;
export type GoogleEvents = ReturnType<GoogleClient['events']>;
