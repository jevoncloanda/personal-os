import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness } from './fixture.mjs';

const { app, pool, call, register } = createHarness();
after(async () => {
  await app.close();
  await pool.end();
});

const push = (token, operations, initialization) => call('POST', '/sync/push', {
  token,
  payload: { operations, ...(initialization && { initialization }) },
});
const pull = (token, query = {}) => call('GET', '/sync/pull?' + new URLSearchParams(query), { token });
const put = (kind, id, data, expectedRevision = null) => ({
  operationId: randomUUID(), kind, id, action: 'put', expectedRevision, data,
});
const remove = (kind, id, expectedRevision) => ({
  operationId: randomUUID(), kind, id, action: 'delete', expectedRevision,
});
const account = (overrides = {}) => ({
  name: 'Cash', currencyCode: 'IDR', openingBalanceMinor: '0', archived: false,
  type: 'CASH', notes: '', ...overrides,
});
const category = (name) => ({ name, kind: 'EXPENSE', archived: false });
const expense = (id, overrides = {}) => ({
  kind: 'EXPENSE', amountMinor: '1', currencyCode: 'IDR', occurredOnEpochDay: 20484,
  fromAccountId: id, toAccountId: null, categoryId: null, note: '', minuteOfDay: 0, ...overrides,
});
const epochDay = (date) => Date.parse(date) / 86_400_000;
const monthly = (anchorEpochDay) => ({
  frequency: 'MONTHLY', interval: 1, anchorEpochDay, untilEpochDay: null,
});
const plan = (id, nextDueEpochDay) => ({
  name: 'Membership', amountMinor: '1', currencyCode: 'IDR', nextDueEpochDay, active: true,
  recurrence: monthly(nextDueEpochDay), description: '', notes: '', accountId: id, categoryId: null,
});

function expect(response, statusCode) {
  assert.equal(response.statusCode, statusCode, response.body);
  return response.json();
}

test('domain identities and receipts are per owner, and cross-user references roll back', async () => {
  const alice = (await register()).accessToken;
  const bob = (await register()).accessToken;
  const common = put('categories', 'default-expense-0', category('Alice'));
  expect(await push(alice, [common, put('accounts', 'alice-only', account())]), 200);
  expect(await push(bob, [{ ...common, data: category('Bob') }]), 200);
  const owned = expect(await pull(bob), 200);
  assert.deepEqual(owned.changes.map((change) => change.data.name), ['Bob']);
  assert.equal(owned.through, '1');

  const invalid = put('entries', 'entry', expense('alice-only'));
  const denied = expect(await push(bob, [
    put('categories', 'rolled-back', category('Rollback')), invalid,
  ]), 409);
  assert.equal(denied.error, 'reference_unavailable');
  assert.equal(denied.operationId, invalid.operationId);
  assert.equal(expect(await pull(bob), 200).through, '1');

  const bobId = expect(await call('GET', '/auth/me', { token: bob }), 200).id;
  await assert.rejects(pool.query(
    "INSERT INTO entries (user_id,id,kind,amount_minor,currency_code,occurred_on_epoch_day," +
      "from_account_id,note,minute_of_day) VALUES ($1,'foreign','EXPENSE',1,'IDR',20484," +
      "'alice-only','',0)",
    [bobId],
  ), { code: '23503' });
  expect(await pull(undefined), 401);
  expect(await push(bob, [{ ...common, userId: bobId }]), 400);
});

test('operation receipts are stable, stale writers conflict, and tombstones reject resurrection', async () => {
  const token = (await register()).accessToken;
  const initial = [
    put('accounts', 'cash', account()), put('entries', 'entry', expense('cash')),
  ];
  const original = expect(await push(token, initial), 200);
  assert.deepEqual(expect(await push(token, initial), 200), original);
  const reused = { ...initial[1], data: expense('cash', { note: 'Different' }) };
  assert.equal(expect(await push(token, [reused]), 409).error, 'operation_id_reused');

  const edits = ['Correction A', 'Correction B'].map((note) =>
    push(token, [put('entries', 'entry', expense('cash', { note }), '1')]));
  const responses = await Promise.all(edits);
  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  const conflict = expect(responses.find(({ statusCode }) => statusCode === 409), 409);
  assert.equal(conflict.error, 'revision_conflict');
  assert.equal(conflict.revision, '2');

  expect(await push(token, [remove('entries', 'entry', '2')]), 200);
  for (const expected of [null, '2', '3']) {
    const stale = expect(await push(token, [put('entries', 'entry', expense('cash'), expected)]), 409);
    assert.equal(stale.error, 'revision_conflict');
    assert.equal(stale.revision, '3');
    assert.equal(stale.deleted, true);
  }
  const changes = expect(await pull(token, { after: '2' }), 200).changes;
  assert.deepEqual(changes.map(({ revision, data }) => [revision, data?.note ?? null]), [
    ['2', responses[0].statusCode === 200 ? 'Correction A' : 'Correction B'], ['3', null],
  ]);
  assert.deepEqual(expect(await push(token, initial), 200).results, original.results);
});

async function waitForBlockedQuery(pattern) {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() " +
        "AND wait_event_type = 'Lock' AND query LIKE $1",
      [pattern],
    );
    if (rows.length > 0) return;
    await delay(15);
  }
  assert.fail('Expected transaction to wait on the database row lock');
}

test('pull paginates a fixed watermark while a later writer waits behind an earlier commit', async () => {
  const token = (await register()).accessToken;
  expect(await push(token, [
    put('accounts', 'cash', account()), put('categories', 'seed', category('Seed')),
  ]), 200);
  const first = expect(await pull(token, { limit: '1' }), 200);
  assert.equal(first.cursor, '1');
  assert.equal(first.through, '2');
  assert.equal(first.changes[0].commitCursor, '2');
  assert.equal(first.more, true);
  assert.equal(expect(await pull(token, { through: '1' }), 409).error, 'invalid_cursor');

  const userId = expect(await call('GET', '/auth/me', { token }), 200).id;
  const blocker = await pool.connect();
  const writes = [];
  try {
    await blocker.query('BEGIN');
    await blocker.query("SELECT 1 FROM accounts WHERE user_id = $1 AND id = 'cash' FOR UPDATE",
      [userId]);
    writes.push(push(token, [put('accounts', 'cash', account({ name: 'Edited' }), '1')]));
    await waitForBlockedQuery('%insert into "accounts"%');
    writes.push(push(token, [put('categories', 'later', category('Later'))]));
    await waitForBlockedQuery('%from "sync_state"%for update%');
    assert.equal(expect(await pull(token, { after: '2' }), 200).through, '2');
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await Promise.all(writes);
  }
  for (const response of await Promise.all(writes)) expect(response, 200);

  const end = expect(await pull(token, { after: first.cursor, through: first.through, limit: '1' }), 200);
  assert.equal(end.more, false);
  assert.deepEqual(end.changes.map(({ recordId, cursor }) => [recordId, cursor]), [['seed', '2']]);
  const next = expect(await pull(token, { after: end.cursor }), 200);
  assert.deepEqual(next.changes.map(({ recordId, cursor }) => [recordId, cursor]), [
    ['cash', '3'], ['later', '4'],
  ]);
});

test('recording, correcting and undoing a subscription payment preserves exact ledger writes', async () => {
  const token = (await register()).accessToken;
  const due = epochDay('2026-01-31');
  const initial = expect(await push(token, [
    put('accounts', 'cash', account()),
    put('accounts', 'min', account({ openingBalanceMinor: '-9223372036854775808' })),
    put('subscriptions', 'plan', plan('cash', due)),
  ]), 200);
  const payment = {
    operationId: randomUUID(), kind: 'subscriptionPayments', id: 'payment', action: 'record',
    data: { subscriptionId: 'plan', dueEpochDay: due, entryId: 'expense' },
    expectedSubscriptionRevision: '1', expense: expense('min'),
  };
  assert.equal(expect(await push(token, [payment]), 409).error, 'ledger_overflow');
  assert.equal(expect(await pull(token, { after: initial.cursor }), 200).changes.length, 0);
  const exact = '9007199254740993';
  const recorded = expect(await push(token, [
    { ...payment, expense: expense('cash', { amountMinor: exact }) },
  ]), 200);
  const paid = expect(await pull(token, { after: initial.cursor }), 200).changes;
  assert.deepEqual(paid.map(({ kind, commitCursor }) => [kind, commitCursor]), [
    ['entries', recorded.cursor], ['subscriptionPayments', recorded.cursor],
    ['subscriptions', recorded.cursor],
  ]);
  assert.equal(paid[0].data.amountMinor, exact);
  assert.equal(paid[2].data.nextDueEpochDay, epochDay('2026-02-28'));
  assert.equal(expect(await push(token, [remove('entries', 'expense', '1')]), 409).error, 'linked_entry');

  expect(await push(token, [{
    operationId: randomUUID(), kind: 'subscriptionPayments', id: 'payment', action: 'correct',
    expectedRevision: '1', expectedEntryRevision: '1', expense: expense('cash'),
  }]), 200);
  expect(await push(token, [{
    operationId: randomUUID(), kind: 'subscriptionPayments', id: 'payment', action: 'undo',
    expectedRevision: '1', expectedEntryRevision: '2', expectedSubscriptionRevision: '2',
  }]), 200);
  const result = expect(await pull(token, { after: recorded.cursor }), 200).changes;
  assert.deepEqual(result.map(({ kind, revision, data }) => [kind, revision, data === null]), [
    ['entries', '2', false], ['subscriptionPayments', '2', true],
    ['entries', '3', true], ['subscriptions', '3', false],
  ]);
  assert.equal(result.at(-1).data.nextDueEpochDay, due);
});

test('interrupted linking retries safely and recurring history survives until the parent tombstone', async () => {
  const token = (await register()).accessToken;
  assert.equal(expect(await pull(token), 200).through, '0');
  const initialization = { id: randomUUID(), complete: false };
  const base = epochDay('2026-11-26');
  const dueAtMillis = Date.parse('2026-11-26T01:00:00Z');
  const reminder = put('reminders', 'reminder', {
    title: 'Repeat', dueAtMillis, completedAtMillis: null, recurrence: monthly(base),
    notes: '', zoneId: 'Asia/Bangkok', dateOnly: false, revision: 2,
  });
  const started = expect(await push(token, [reminder], initialization), 200);
  assert.equal(expect(await pull(token), 409).error, 'initialization_in_progress');
  assert.equal(expect(await push(token, [reminder]), 409).error, 'initialization_in_progress');
  assert.deepEqual(expect(await push(token, [reminder], initialization), 200), started);

  const key = Buffer.from('reminder').toString('base64url') + '.2.' + base;
  const completion = put('reminderCompletions', key, {
    reminderId: 'reminder', revision: 2, occurrenceEpochDay: base, completedAtMillis: dueAtMillis,
  });
  const final = { ...initialization, complete: true };
  const finished = expect(await push(token, [completion], final), 200);
  assert.deepEqual(expect(await push(token, [completion], final), 200), finished);
  assert.equal(expect(await push(token, [], { id: randomUUID(), complete: true }), 409).error,
    'reconciliation_required');
  assert.deepEqual(expect(await pull(token), 200).changes.map(({ kind }) => kind),
    ['reminders', 'reminderCompletions']);
  expect(await push(token, [remove('reminders', 'reminder', '1')]), 200);
  const tombstones = expect(await pull(token, { after: finished.cursor }), 200).changes;
  assert.deepEqual(tombstones.map(({ kind, data, revision }) => [kind, data, revision]), [
    ['reminderCompletions', null, '2'], ['reminders', null, '2'],
  ]);
});
