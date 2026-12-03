import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { createHarness, newCredentials } from './fixture.mjs';

const origin = 'http://127.0.0.1:5173';
const { app, pool, register } = createHarness({ browserOrigin: origin });
after(async () => {
  await app.close();
  await pool.end();
});

function call(method, path, { cookies, sessionId, payload, headers = {} } = {}) {
  return app.inject({
    method,
    url: `/v1${path}`,
    payload,
    headers: Object.fromEntries(Object.entries({
      host: new URL(origin).host,
      origin,
      'x-poros-browser': '1',
      'x-poros-session': sessionId,
      cookie: cookies,
      ...headers,
    }).filter(([, value]) => value !== undefined)),
  });
}

function cookieHeader(response) {
  return response.headers['set-cookie'].map((cookie) => {
    assert.match(cookie, /^__Host-poros-(access|refresh)=/);
    assert.match(cookie, /Path=\/; HttpOnly; Secure; SameSite=Strict/);
    return cookie.split(';', 1)[0];
  }).join('; ');
}

test('browser cookies rotate, require request and session binding, and revoke safely', async () => {
  const created = await call('POST', '/auth/register', { payload: newCredentials() });
  assert.equal(created.statusCode, 201);
  const { deviceId: sessionId } = created.json();
  assert.deepEqual(created.json(), { deviceId: sessionId });
  const cookies = cookieHeader(created);
  const other = await register();

  const crossed = await call('POST', '/auth/browser/logout', {
    cookies, sessionId, headers: { origin: 'http://127.0.0.1:5174' },
  });
  assert.equal(crossed.statusCode, 403);
  assert.equal(crossed.headers['set-cookie'], undefined);
  assert.equal((await call('GET', '/sync/pull', { cookies, sessionId: other.deviceId })).statusCode, 401);
  assert.equal((await call('GET', '/sync/pull', {
    cookies, sessionId, headers: { 'x-poros-browser': undefined },
  })).statusCode, 401);

  const push = await call('POST', '/sync/push', {
    cookies,
    sessionId,
    payload: { operations: [{
      operationId: randomUUID(),
      kind: 'categories',
      id: randomUUID(),
      action: 'put',
      expectedRevision: null,
      data: { name: 'Browser test', kind: 'EXPENSE', archived: false },
    }] },
  });
  assert.equal(push.statusCode, 200);
  const owner = await call('GET', '/sync/pull', { cookies, sessionId });
  assert.equal(owner.json().changes.length, 1);

  const isolated = await app.inject({
    url: '/v1/sync/pull',
    headers: { authorization: `Bearer ${other.accessToken}` },
  });
  assert.deepEqual(isolated.json().changes, []);

  const rotated = await call('POST', '/auth/browser/refresh', { cookies, sessionId });
  assert.equal(rotated.statusCode, 200);
  const next = cookieHeader(rotated);
  assert.notEqual(next, cookies);
  const mismatched = await call('POST', '/auth/browser/logout', {
    cookies: next, sessionId: other.deviceId,
  });
  assert.equal(mismatched.statusCode, 401);
  assert.equal(mismatched.headers['set-cookie'], undefined);
  const logout = await call('POST', '/auth/browser/logout', {
    cookies: next.split('; ')[1], sessionId,
  });
  assert.equal(logout.statusCode, 204);
  assert.ok(logout.headers['set-cookie'].every((cookie) => cookie.includes('Max-Age=0')));
  assert.equal((await call('GET', '/auth/browser/session', { cookies: next })).statusCode, 401);
  assert.equal((await call('POST', '/auth/browser/refresh', { cookies: next })).statusCode, 401);
});
