import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createHarness } from './fixture.mjs';

const dayMillis = 86_400_000;
const today = Math.floor(Date.now() / dayMillis);
const date = (day) => new Date(day * dayMillis).toISOString().slice(0, 10);
const basicDate = (day) => date(day).replaceAll('-', '');
const utc = (milliseconds) => new Date(milliseconds).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
const recurrence = (anchorEpochDay, frequency = null, untilEpochDay = null) =>
  ({ anchorEpochDay, frequency, untilEpochDay, interval: 1 });
const put = (kind, id, data) => ({
  operationId: randomUUID(), kind, id, action: 'put', expectedRevision: null, data,
});
const options = { includeEvents: true, includeReminders: true, includeRenewals: false };
const path = '/calendar/subscription';

function success(response, status = 200) {
  assert.equal(response.statusCode, status, response.body);
  return response.json();
}

test('private calendar projects compatible records and supports authenticated revocation', async (t) => {
  const { app, pool, call, register } = createHarness({
    calendarKey: randomBytes(32).toString('base64url'),
  });
  t.after(async () => { await app.close(); await pool.end(); });
  const owner = (await register()).accessToken;
  const other = (await register()).accessToken;
  const request = (method, url, token, payload) => call(method, url, { token, payload });
  const feed = (url) => app.inject({ method: 'GET', url });
  const settings = (token) => request('GET', path, token);
  assert.equal((await settings()).statusCode, 401);
  assert.equal(success(await call('GET', '/auth/capabilities')).calendarSubscriptions, true);
  assert.deepEqual(success(await settings(owner)), { enabled: false, ...options, feedPath: null });
  assert.equal((await pool.query('SELECT 1 FROM calendar_subscriptions')).rowCount, 0);
  assert.equal((await request('PUT', path, owner, { ...options, userId: randomUUID() })).statusCode, 400);

  const first = today + 1;
  const zoneId = 'America/New_York';
  const start = Temporal.PlainDate.from(date(first)).toZonedDateTime({
    timeZone: zoneId, plainTime: '09:15',
  }).epochMilliseconds;
  const title = 'Roadmap, one; slash\\\n' + '🌿'.repeat(25);
  const timed = {
    title, startsAtMillis: start, endsAtMillis: start + 3600_000, zoneId, allDay: false,
    location: 'Excluded location', notes: 'Excluded private notes', revision: 0,
    recurrence: recurrence(first),
  };
  const allDay = {
    ...timed, title: 'All-day span', allDay: true, zoneId: 'UTC',
    startsAtMillis: first * dayMillis, endsAtMillis: (first + 2) * dayMillis,
  };
  let month = Temporal.PlainDate.from(date(first)).with({ day: 1 });
  while (month.daysInMonth !== 31 || month.add({ months: 1 }).daysInMonth === 31 ||
      month.with({ day: 31 }).toString() < date(first)) {
    month = month.add({ months: 1 });
  }
  const anchor = Date.parse(month.with({ day: 31 }).toString()) / dayMillis;
  const lastNext = month.add({ months: 1 });
  const clamped = Date.parse(lastNext.with({ day: lastNext.daysInMonth }).toString()) / dayMillis;
  const monthly = {
    ...allDay, title: 'Clamped monthly', startsAtMillis: anchor * dayMillis,
    endsAtMillis: (anchor + 1) * dayMillis, recurrence: recurrence(anchor, 'MONTHLY', clamped),
  };
  const reminder = {
    title: 'Recurring reminder', dueAtMillis: first * dayMillis, completedAtMillis: null,
    recurrence: recurrence(first, 'DAILY', first + 2), dateOnly: true, zoneId: 'UTC',
    notes: '', revision: 0,
  };
  const plan = {
    name: 'Test plan', active: true, nextDueEpochDay: first,
    recurrence: recurrence(first, 'DAILY', first + 1), amountMinor: '91827364', currencyCode: 'USD',
    description: 'Excluded payment description', notes: '', accountId: 'cash', categoryId: null,
  };
  const initialization = { id: randomUUID(), complete: true };
  success(await request('POST', '/sync/push', owner, { initialization, operations: [
    put('events', 'timed', timed),
    put('events', 'span', allDay),
    put('events', 'monthly', monthly),
    put('reminders', 'recurring', reminder),
    put('reminders', 'completed', {
      ...reminder, title: 'Completed once', completedAtMillis: first * dayMillis,
      recurrence: recurrence(first),
    }),
    put('reminderCompletions', 'cmVjdXJyaW5n.0.' + first, {
      reminderId: 'recurring', revision: 0, occurrenceEpochDay: first, completedAtMillis: first * dayMillis,
    }),
    put('accounts', 'cash', {
      name: 'Cash', currencyCode: 'USD', openingBalanceMinor: '0', archived: false, type: 'CASH', notes: '',
    }),
    put('entries', 'payment-entry', {
      kind: 'EXPENSE', amountMinor: plan.amountMinor, currencyCode: 'USD', occurredOnEpochDay: first,
      fromAccountId: 'cash', toAccountId: null, categoryId: null, note: 'Excluded transaction', minuteOfDay: 0,
    }),
    put('subscriptions', 'plan', plan),
    {
      operationId: randomUUID(), kind: 'subscriptionPayments', id: 'payment', action: 'import',
      data: { subscriptionId: 'plan', dueEpochDay: first, entryId: 'payment-entry' },
    },
  ] }));
  success(await request('POST', '/sync/push', other, {
    operations: [put('events', 'timed', { ...timed, title: 'Other account only' })],
  }));

  const enabled = success(await request('PUT', path, owner, options));
  assert.match(enabled.feedPath, /^\/cal\/[A-Za-z0-9_-]{43}\.ics$/);
  const independent = success(await request('PUT', path, other, options));
  assert.equal(success(await settings(owner)).feedPath, enabled.feedPath);
  assert.equal(success(await settings(other)).feedPath, independent.feedPath);
  assert.notEqual(enabled.feedPath, independent.feedPath);
  assert.equal((await settings(enabled.feedPath.split('/')[2].slice(0, -4))).statusCode, 401);
  assert.equal((await feed('/cal/' + 'a'.repeat(43) + '.ics')).statusCode, 404);
  const response = await feed(enabled.feedPath);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'text/calendar; charset=utf-8');
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.match(response.headers['x-robots-tag'], /noindex/);
  assert.ok(response.body.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(!response.body.replaceAll('\r\n', '').includes('\n'));
  const unfolded = response.body.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:Roadmap\\, one\\; slash\\\\\\n' + '🌿'.repeat(25)));
  assert.ok(unfolded.includes('DTSTART:' + utc(start) + '\r\nDTEND:' + utc(start + 3600_000)));
  assert.ok(unfolded.includes('SUMMARY:All-day span\r\nDTSTART;VALUE=DATE:' + basicDate(first) +
    '\r\nDTEND;VALUE=DATE:' + basicDate(first + 2)));
  assert.ok(unfolded.includes('SUMMARY:Clamped monthly\r\nDTSTART;VALUE=DATE:' + basicDate(clamped)));
  assert.ok(!unfolded.includes('RRULE'));
  assert.ok(!unfolded.includes('SUMMARY:Recurring reminder\r\nDTSTART;VALUE=DATE:' + basicDate(first)));
  assert.ok(unfolded.includes('SUMMARY:Recurring reminder\r\nDTSTART;VALUE=DATE:' + basicDate(first + 1) +
    '\r\nEND:VEVENT'));
  for (const excluded of ['Completed once', 'Renewal:', 'Other account only', 'Excluded', '91827364']) {
    assert.ok(!unfolded.includes(excluded));
  }
  const otherBody = (await feed(independent.feedPath)).body;
  assert.ok(otherBody.includes('Other account only'));
  assert.ok(!otherBody.includes('All-day span'));

  assert.equal(success(await request('PUT', path, owner, { ...options, includeRenewals: true })).feedPath,
    enabled.feedPath);
  const renewals = (await feed(enabled.feedPath)).body;
  assert.ok(renewals.includes('SUMMARY:Renewal: Test plan\r\nDTSTART;VALUE=DATE:' + basicDate(first + 1)));
  assert.ok(!renewals.includes('SUMMARY:Renewal: Test plan\r\nDTSTART;VALUE=DATE:' + basicDate(first)));
  assert.ok(!renewals.includes(plan.amountMinor));

  const regenerated = success(await request('POST', path + '/regenerate', owner));
  assert.notEqual(regenerated.feedPath, enabled.feedPath);
  assert.equal((await feed(enabled.feedPath)).statusCode, 404);
  assert.deepEqual((await feed(regenerated.feedPath)).body.match(/^UID:.+$/gm), renewals.match(/^UID:.+$/gm));
  assert.equal(success(await request('DELETE', path, owner)).feedPath, null);
  assert.equal((await feed(regenerated.feedPath)).statusCode, 404);
  assert.equal((await feed(independent.feedPath)).statusCode, 200);
  assert.equal((await request('POST', path + '/regenerate', owner)).statusCode, 404);
});
