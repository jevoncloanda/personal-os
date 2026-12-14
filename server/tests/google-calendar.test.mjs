import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { createApp } from '../dist/app.js';
import { createGoogleClient, GoogleApiError } from '../dist/google-calendar/google.js';
import { inboundDecision, pullGoogleEvents } from '../dist/google-calendar/inbound.js';
import { googleEventToPoros, porosToGoogleEvent } from '../dist/google-calendar/mapper.js';
import { createGoogleCalendarSync } from '../dist/google-calendar/service.js';
import { createHarness } from './fixture.mjs';

const { app, db, pool, call, register, config } = createHarness();
after(async () => {
  await app.close();
  await pool.end();
});

const allDayEvent = {
  id: 'google-event',
  start: { date: '2026-12-14' },
  end: { date: '2026-12-16' },
  description: 'Two calendar days',
};

test('maps exclusive all-day boundaries in Jakarta and supplies timed reminder duration', () => {
  const mapped = googleEventToPoros(allDayEvent);
  assert.equal(mapped.title, '(No title)');
  assert.equal(mapped.notes, allDayEvent.description);
  assert.equal(mapped.startsAtMillis, Date.parse('2026-12-14T00:00:00+07:00'));
  assert.equal(mapped.endsAtMillis, Date.parse('2026-12-16T00:00:00+07:00'));
  const event = porosToGoogleEvent('event-1', { kind: 'events', data: mapped });
  assert.deepEqual(event.start, allDayEvent.start);
  assert.deepEqual(event.end, allDayEvent.end);
  assert.equal(event.extendedProperties.private.poros_id, 'event-1');

  const dueAtMillis = Date.parse('2026-12-14T09:00:00+07:00');
  const reminder = porosToGoogleEvent('reminder-1', {
    kind: 'reminders',
    data: { ...mapped, dueAtMillis, dateOnly: false },
  });
  assert.equal(reminder.start.dateTime, '2026-12-14T02:00:00.000Z');
  assert.equal(reminder.end.dateTime, '2026-12-14T02:30:00.000Z');
});

test('preserves clamped month ends and a timed recurrence cutoff', () => {
  const data = googleEventToPoros({
    id: 'month-end',
    start: { dateTime: '2026-01-31T09:00:00+07:00', timeZone: 'Asia/Jakarta' },
    end: { dateTime: '2026-01-31T10:00:00+07:00' },
  });
  data.recurrence.frequency = 'MONTHLY';
  data.recurrence.untilEpochDay = Date.parse('2026-07-31') / 86_400_000;
  const event = porosToGoogleEvent('month-end', { kind: 'events', data });
  assert.match(event.recurrence[0], /BYMONTHDAY=28,29,30,31;BYSETPOS=-1;UNTIL=20260731T020000Z$/);
  assert.deepEqual(googleEventToPoros({ id: 'month-end', ...event }), data);
});

test('matching ETags suppress writes and newer timestamps win', () => {
  const existing = { googleEtag: 'poros-echo', updatedAt: new Date('2026-12-14T02:00:00Z') };
  assert.equal(inboundDecision(existing, { etag: 'poros-echo' }), 'echo');
  assert.equal(inboundDecision(existing, { etag: 'older', updated: '2026-12-14T01:59:00Z' }), 'local');
  assert.equal(inboundDecision(existing, { etag: 'newer', updated: '2026-12-14T02:01:00Z' }), 'write');
  assert.equal(inboundDecision(existing, { status: 'cancelled' }), 'delete');
});

test('410 resets the saved cursor and paginates a full sync with fixed list parameters', async () => {
  const requests = [];
  const seen = [];
  const api = {
    async list(query) {
      requests.push(Object.fromEntries(query));
      if (query.has('syncToken')) throw new GoogleApiError(410, 'list');
      if (!query.has('pageToken')) return { items: [{ id: 'first' }], nextPageToken: 'more' };
      return { items: [{ id: 'second' }], nextSyncToken: 'next' };
    },
  };
  const now = Date.parse('2026-12-14T02:00:00Z');
  let reset = 0;
  const next = await pullGoogleEvents(api, 'expired', async () => { reset++; },
    async ({ id }) => seen.push(id), async (ids) => assert.deepEqual([...ids], ['first', 'second']), now);
  assert.equal(next, 'next');
  assert.equal(reset, 1);
  assert.deepEqual(seen, ['first', 'second']);
  assert.deepEqual(requests, [
    { singleEvents: 'false', showDeleted: 'true', syncToken: 'expired' },
    { singleEvents: 'false', showDeleted: 'false', timeMin: '2026-11-14T02:00:00.000Z' },
    { singleEvents: 'false', showDeleted: 'false', timeMin: '2026-11-14T02:00:00.000Z', pageToken: 'more' },
  ]);
});

test('integration routes require Poros authentication and reject an invalid OAuth state', async () => {
  const integrationApp = createApp({
    ...config,
    googleCalendar: {
      clientId: 'poros-test', clientSecret: 'client-secret', encryptionKey: randomBytes(32),
      redirectUri: 'http://127.0.0.1:3026/api/integrations/google-calendar/callback',
    },
  }, db, false);
  try {
    const path = '/api/integrations/google-calendar';
    const { accessToken } = await register();
    const headers = { authorization: 'Bearer ' + accessToken };
    assert.equal((await integrationApp.inject(path + '/connect')).statusCode, 401);
    const connect = await integrationApp.inject({ url: path + '/connect', headers });
    assert.equal(connect.statusCode, 200);
    assert.equal(connect.headers['cache-control'], 'no-store');
    const scopes = new URL(connect.json().authorizationUrl).searchParams.get('scope').split(' ');
    assert.ok(scopes.includes('https://www.googleapis.com/auth/calendar.events'));
    const callback = await integrationApp.inject(
      path + '/callback?state=bad&code=fake&scope=openid&authuser=0&prompt=consent',
    );
    assert.equal(callback.statusCode, 400);
    assert.equal(callback.json().error, 'Google Calendar authorization failed');
    assert.equal((await integrationApp.inject({ method: 'POST', url: path + '/sync' })).statusCode, 401);
    assert.equal((await integrationApp.inject({ method: 'POST', url: path + '/sync', headers })).statusCode, 404);
  } finally {
    await integrationApp.close();
  }
});

test('syncs Android and Google mutations through PostgreSQL without echo writes', async () => {
  const { accessToken, deviceId } = await register();
  const { id: userId } = (await call('GET', '/auth/me', { token: accessToken })).json();
  const mutations = [];
  let delta = [];
  let inserted;
  let refreshCount = 0;
  let patchMissing = false;
  const google = createGoogleCalendarSync(db, pool, {
    clientId: 'poros-test', clientSecret: 'client-secret',
    redirectUri: 'http://127.0.0.1:3026/api/integrations/google-calendar/callback',
    encryptionKey: randomBytes(32),
  }, config.signingKey, assert.fail, async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      if (options.body.get('grant_type') === 'refresh_token') {
        assert.equal(options.body.get('refresh_token'), 'plain-refresh');
        refreshCount++;
        return Response.json({ access_token: 'renewed-access', expires_in: 3600 });
      }
      assert.ok(options.body.get('code_verifier'));
      return Response.json({ access_token: 'plain-access', refresh_token: 'plain-refresh', expires_in: 10 });
    }
    if (url.hostname === 'openidconnect.googleapis.com') return Response.json({ sub: 'google-account' });
    assert.equal(options.headers.authorization, 'Bearer renewed-access');
    if (!options.method) return Response.json({ items: delta, nextSyncToken: 'cursor' });
    mutations.push(options.method);
    if (options.method === 'DELETE') return new Response(null, { status: 410 });
    if (patchMissing && options.method === 'PATCH') {
      patchMissing = false;
      return new Response(null, { status: 404 });
    }
    const data = JSON.parse(options.body);
    inserted = { ...data, id: data.id ?? inserted.id, etag: `etag-${mutations.length}` };
    inserted.updated = new Date().toISOString();
    return Response.json(inserted);
  });

  const authorization = new URL(await google.client.authorizationUrl(userId, deviceId));
  assert.equal(authorization.searchParams.get('access_type'), 'offline');
  assert.equal(authorization.searchParams.get('prompt'), 'consent');
  const state = authorization.searchParams.get('state');
  assert.deepEqual(await google.client.verifyState(state), { userId, sessionId: deviceId });
  await assert.rejects(google.client.verifyState(state + 'invalid'));
  assert.equal(await google.connectAccount(userId, deviceId, 'code', state), 'connected');
  const connection = (await pool.query(
    'select access_token, refresh_token from google_calendar_connections where user_id = $1', [userId],
  )).rows[0];
  assert.notEqual(connection.access_token, 'plain-access');
  assert.notEqual(connection.refresh_token, 'plain-refresh');

  const put = (title, expectedRevision) => ({
    operationId: randomUUID(), kind: 'events', id: 'poros-event', action: 'put', expectedRevision,
    data: { ...googleEventToPoros(allDayEvent), title },
  });
  const push = async (operation) => {
    const response = await call('POST', '/sync/push', {
      token: accessToken, payload: { operations: [operation] },
    });
    assert.equal(response.statusCode, 200, response.body);
  };
  const pull = async () => (await call('GET', '/sync/pull', { token: accessToken })).json();
  await push(put('From Android', null));
  await google.syncGoogleCalendarForUser(userId);
  assert.equal(refreshCount, 1);
  assert.equal(inserted.summary, 'From Android');
  assert.deepEqual(mutations, ['POST']);

  delta = [inserted];
  await google.syncGoogleCalendarForUser(userId);
  assert.equal((await pull()).changes.length, 1);
  assert.deepEqual(mutations, ['POST']);

  await push(put('Android edit', '1'));
  // The local write wins an older Google delta and retains its outbound job.
  delta = [{ ...inserted, summary: 'Stale Google edit', etag: 'stale', updated: '2026-01-01T00:00:00Z' }];
  await google.syncGoogleCalendarForUser(userId);
  assert.equal(inserted.summary, 'Android edit');
  assert.deepEqual(mutations, ['POST', 'PATCH']);
  assert.equal((await pull()).changes.length, 2);

  const previousId = inserted.id;
  patchMissing = true;
  delta = [];
  await push(put('Replace missing copy', '2'));
  await google.syncGoogleCalendarForUser(userId);
  assert.notEqual(inserted.id, previousId);
  assert.equal(inserted.summary, 'Replace missing copy');
  assert.deepEqual(mutations, ['POST', 'PATCH', 'PATCH', 'POST']);

  delta = [
    { ...inserted, summary: 'Google edit', etag: 'fresh', updated: new Date(Date.now() + 1000).toISOString() },
    { ...allDayEvent, etag: 'new-google-event' },
  ];
  await google.syncGoogleCalendarForUser(userId);
  const changes = (await pull()).changes;
  assert.equal(changes[3].data.title, 'Google edit');
  assert.equal(changes[4].data.title, '(No title)');
  assert.deepEqual(mutations, ['POST', 'PATCH', 'PATCH', 'POST']);

  delta = [{ id: allDayEvent.id, status: 'cancelled' }];
  await push({
    operationId: randomUUID(), kind: 'events', id: 'poros-event', action: 'delete', expectedRevision: '4',
  });
  await google.syncGoogleCalendarForUser(userId);
  assert.deepEqual((await pull()).changes.slice(-2).map(({ data }) => data), [null, null]);
  assert.deepEqual(mutations, ['POST', 'PATCH', 'PATCH', 'POST', 'DELETE']);
  const status = (await pool.query(
    'select sync_status, sync_token from google_calendar_connections where user_id = $1', [userId],
  )).rows[0];
  assert.deepEqual(status, { sync_status: 'idle', sync_token: 'cursor' });
});

test('patch nullifies opposing date fields and out-of-range Google dates are skipped', async () => {
  assert.equal(googleEventToPoros({ id: 'too-early', start: { date: '0000-01-01' }, end: { date: '0000-01-02' } }), undefined);
  const bodies = [];
  const client = createGoogleClient({
    clientId: 'poros-test', clientSecret: 'client-secret',
    redirectUri: 'http://127.0.0.1:3026/api/integrations/google-calendar/callback',
    encryptionKey: randomBytes(32),
  }, config.signingKey, async (_url, options) => {
    bodies.push({ method: options.method, body: JSON.parse(options.body) });
    return Response.json({ id: 'evt-1', etag: 'e1' });
  });
  const eventsApi = client.events('token', 'primary');
  await eventsApi.insert({ start: { date: '2026-12-14' }, end: { date: '2026-12-15' } });
  await eventsApi.patch('evt-1', {
    start: { dateTime: '2026-12-14T02:00:00.000Z', timeZone: 'Asia/Jakarta' },
    end: { dateTime: '2026-12-14T03:00:00.000Z', timeZone: 'Asia/Jakarta' },
  }, 'e1');
  await eventsApi.patch('evt-1', {
    start: { date: '2026-12-14' }, end: { date: '2026-12-15' },
  }, 'e1');
  assert.deepEqual(bodies[0].body.start, { date: '2026-12-14' });
  assert.deepEqual(bodies[1].body.start, { date: null, dateTime: '2026-12-14T02:00:00.000Z', timeZone: 'Asia/Jakarta' });
  assert.deepEqual(bodies[2].body.start, { date: '2026-12-14', dateTime: null, timeZone: null });
});

test('overlapping sync calls are skipped by lock and errors persist sync_status and last_error', async () => {
  const { accessToken, deviceId } = await register();
  const { id: userId } = (await call('GET', '/auth/me', { token: accessToken })).json();
  let releaseList;
  let listCalls = 0;
  let failList = false;
  const warnings = [];
  const google = createGoogleCalendarSync(db, pool, {
    clientId: 'poros-test', clientSecret: 'client-secret',
    redirectUri: 'http://127.0.0.1:3026/api/integrations/google-calendar/callback',
    encryptionKey: randomBytes(32),
  }, config.signingKey, (msg) => warnings.push(msg), async (input) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      return Response.json({ access_token: 'ok-access', refresh_token: 'ok-refresh', expires_in: 3600 });
    }
    if (url.hostname === 'openidconnect.googleapis.com') return Response.json({ sub: 'google-lock-user' });
    listCalls++;
    if (failList) return new Response(null, { status: 503 });
    await new Promise((resolve) => { releaseList = resolve; });
    return Response.json({ items: [], nextSyncToken: 'lock-cursor' });
  });

  const authUrl = new URL(await google.client.authorizationUrl(userId, deviceId));
  const state = authUrl.searchParams.get('state');
  assert.equal(await google.connectAccount(userId, deviceId, 'code', state), 'connected');

  const first = google.syncGoogleCalendarForUser(userId);
  while (!releaseList) await new Promise((resolve) => setTimeout(resolve, 10));
  const during = (await pool.query(
    'select sync_status from google_calendar_connections where user_id = $1', [userId],
  )).rows[0];
  assert.equal(during.sync_status, 'syncing');

  // Overlapping run skips immediately while the first run holds the per-user lock.
  await google.syncGoogleCalendarForUser(userId);
  assert.equal(listCalls, 1);

  releaseList();
  await first;
  const afterOk = (await pool.query(
    'select sync_status, last_error, sync_token from google_calendar_connections where user_id = $1', [userId],
  )).rows[0];
  assert.deepEqual(afterOk, { sync_status: 'idle', last_error: null, sync_token: 'lock-cursor' });

  failList = true;
  await google.syncGoogleCalendarForUser(userId);
  const afterFail = (await pool.query(
    'select sync_status, last_error from google_calendar_connections where user_id = $1', [userId],
  )).rows[0];
  assert.equal(afterFail.sync_status, 'error');
  assert.match(afterFail.last_error, /503/);
  assert.equal(warnings.length, 1);
});
