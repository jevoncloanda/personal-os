import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createApp } from '../dist/app.js';
import { readConfig } from '../dist/config.js';
import { connectDatabase } from '../dist/db/client.js';

export function createHarness({ calendarKey, browserOrigin } = {}) {
  const testUrl = process.env.POROS_TEST_DATABASE_URL;
  assert.ok(testUrl, 'Set POROS_TEST_DATABASE_URL to a disposable migrated database');
  const parsed = new URL(testUrl);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname));
  assert.ok(parsed.pathname.endsWith('_test'), 'Use a database whose name ends in _test');

  const config = readConfig({
    NODE_ENV: 'test',
    DATABASE_URL: testUrl,
    ACCESS_TOKEN_SECRET: randomBytes(32).toString('base64url'),
    ALLOW_REGISTRATION: 'true',
    CALENDAR_TOKEN_KEY: calendarKey,
    BROWSER_ORIGIN: browserOrigin,
  });
  const { db, pool } = connectDatabase(config.databaseUrl);
  const app = createApp(config, db, false);
  function call(method, path, { payload, token, remoteAddress = '127.0.0.1' } = {}) {
    return app.inject({
      method,
      url: `/v1${path}`,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      remoteAddress,
    });
  }
  async function register(payload = newCredentials(), remoteAddress) {
    const response = await call('POST', '/auth/register', { payload, remoteAddress });
    assert.equal(response.statusCode, 201);
    assert.equal(response.headers['cache-control'], 'no-store');
    return response.json();
  }
  return { app, db, pool, call, register, config };
}

export const newCredentials = () => ({
  email: `${randomUUID()}@poros.test`,
  password: randomBytes(24).toString('base64url'),
  deviceName: 'Test device',
});
