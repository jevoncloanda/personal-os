import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createHarness, newCredentials } from './fixture.mjs';

const { app, pool, call, register } = createHarness();
let address;
before(async () => {
  address = await app.listen({ host: '127.0.0.1', port: 0 });
});
after(async () => {
  await app.close();
  await pool.end();
});

test('migrated database is ready over HTTP', async () => {
  for (const endpoint of ['health', 'ready']) {
    const response = await fetch(`${address}/v1/${endpoint}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  }
});

test('credentials normalize, issue a new device at login and fail generically', async () => {
  const payload = newCredentials();
  const registered = await register({ ...payload, email: ` ${payload.email.toUpperCase()} ` });
  const duplicate = await call('POST', '/auth/register', { payload });
  assert.equal(duplicate.statusCode, 409);
  const wrong = await call('POST', '/auth/login', {
    payload: { ...payload, password: 'wrong password' },
  });
  const unknown = await call('POST', '/auth/login', { payload: newCredentials() });
  assert.equal(wrong.statusCode, 401);
  assert.equal(unknown.statusCode, 401);
  assert.deepEqual(wrong.json(), unknown.json());
  assert.equal((await call('GET', '/auth/me', { token: registered.deviceId })).statusCode, 401);

  const login = await call('POST', '/auth/login', { payload });
  assert.equal(login.statusCode, 200);
  const session = login.json();
  assert.notEqual(session.deviceId, registered.deviceId);
  const me = await call('GET', '/auth/me', { token: session.accessToken });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().email, payload.email);
  assert.equal(me.json().status, 'active');
  assert.deepEqual(Object.keys(me.json()).sort(), ['createdAt', 'email', 'id', 'status']);
});

test('refresh rotates and concurrent reuse revokes the whole device session', async () => {
  const first = await register();
  const refresh = (refreshToken) => call('POST', '/auth/refresh', { payload: { refreshToken } });

  const rotated = await refresh(first.refreshToken);
  assert.equal(rotated.statusCode, 200);
  assert.equal(rotated.json().deviceId, first.deviceId);
  assert.notEqual(rotated.json().refreshToken, first.refreshToken);

  const results = await Promise.all([
    refresh(rotated.json().refreshToken),
    refresh(rotated.json().refreshToken),
  ]);
  assert.deepEqual(results.map((response) => response.statusCode).sort(), [200, 401]);
  const newest = results.find((response) => response.statusCode === 200).json();
  assert.equal((await refresh(newest.refreshToken)).statusCode, 401);
  assert.equal((await call('GET', '/auth/me', { token: newest.accessToken })).statusCode, 401);
});

test('devices are private to their owner and logout and remote revocation invalidate tokens', async () => {
  const alice = await register();
  const credentials = newCredentials();
  const bob = await register(credentials);
  const secondLogin = await call('POST', '/auth/login', { payload: credentials });
  assert.equal(secondLogin.statusCode, 200);
  const secondBob = secondLogin.json();

  const devices = await call('GET', '/devices', { token: alice.accessToken });
  assert.equal(devices.statusCode, 200);
  assert.deepEqual(devices.json().map(({ id, current }) => ({ id, current })), [
    { id: alice.deviceId, current: true },
  ]);
  const revokeBob = (token) => call('DELETE', `/devices/${bob.deviceId}`, { token });
  const denied = await revokeBob(alice.accessToken);
  assert.equal(denied.statusCode, 404);
  assert.equal((await call('GET', '/auth/me', { token: bob.accessToken })).statusCode, 200);
  assert.equal((await revokeBob(secondBob.accessToken)).statusCode, 204);
  assert.equal((await call('GET', '/auth/me', { token: bob.accessToken })).statusCode, 401);
  assert.equal((await call('POST', '/auth/refresh', {
    payload: { refreshToken: bob.refreshToken },
  })).statusCode, 401);
  assert.equal((await call('POST', '/auth/logout', { token: alice.accessToken })).statusCode, 204);
  assert.equal((await call('GET', '/devices', { token: alice.accessToken })).statusCode, 401);
  assert.equal((await call('GET', '/auth/me', { token: secondBob.accessToken })).statusCode, 200);
});

test('invalid request fields are rejected and password endpoints are rate limited', async () => {
  const payload = { ...newCredentials(), userId: randomUUID() };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await call('POST', '/auth/login', { payload, remoteAddress: '127.0.0.2' });
    assert.equal(response.statusCode, 400);
  }
  const limited = await call('POST', '/auth/login', { payload, remoteAddress: '127.0.0.2' });
  assert.equal(limited.statusCode, 429);
  assert.ok(limited.headers['retry-after']);
});
