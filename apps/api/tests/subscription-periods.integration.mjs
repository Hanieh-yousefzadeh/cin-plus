import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setUserBlocked } from '../dist/admin-users/service.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { startServer } from '../dist/server.js';
import { timestampFromUs } from '../dist/subscription-periods/calendar.js';
import {
  appendManualPeriod, pauseSubscriptionPeriods, planPurchasedPeriod, purchasedQueueCapacity, resumeSubscriptionPeriods,
} from '../dist/subscription-periods/service.js';
import { withUserLock } from '../dist/user-auth/service.js';

const month = { value: 1, unit: 'month' };
const micros = text => BigInt(Date.parse(text)) * 1000n;
const january = micros('2026-01-01T00:00:00Z');
const february = micros('2026-02-01T00:00:00Z');
const march = micros('2026-03-01T00:00:00Z');
const april = micros('2026-04-01T00:00:00Z');

async function fixture(t) {
  const value = process.env.TEST_DATABASE_URL;
  const url = URL.parse(value ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash);
  const db = getDatabase(url.href);
  const users = [], plans = [], orders = [], admins = [];
  let shutdown;
  t.after(async () => {
    try {
      await db.subscriptionPeriod.deleteMany({ where: { user_id: { in: users } } });
      await db.$transaction(async tx => {
        // Only fixture orders are removed. Their delivered funding cannot be detached.
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.paymentReceipt.deleteMany({ where: { order_id: { in: orders } } });
        await tx.paymentAttempt.deleteMany({ where: { order_id: { in: orders } } });
        await tx.subscriptionOrder.deleteMany({ where: { id: { in: orders } } });
      });
      await db.subscriptionPlan.deleteMany({ where: { id: { in: plans } } });
      await db.authSession.deleteMany({ where: { OR: [{ user_id: { in: users } }, { admin_id: { in: admins } }] } });
      await db.adminAccount.deleteMany({ where: { id: { in: admins } } });
      await db.userAccount.deleteMany({ where: { id: { in: users } } });
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });

  async function user() {
    const id = randomUUID();
    await db.userAccount.create({ data: {
      id, username_key: 'schedule-' + id, mobile_key: id, registered_email_key: id + '@example.test',
      mobile_verified_at: new Date(), password_hash: 'fixture', status: 'active',
    } });
    users.push(id);
    return id;
  }
  async function plan() {
    const id = randomUUID();
    await db.subscriptionPlan.create({ data: { id, name: 'Schedule fixture', term: 'one_month', price_toman: 1n, is_active: true } });
    plans.push(id);
    return id;
  }
  async function order(userId, planId) {
    const id = randomUUID();
    await db.subscriptionOrder.create({ data: {
      id, user_id: userId, plan_id: planId, plan_name_snapshot: 'Schedule fixture', term_snapshot: 'one_month',
      amount_snapshot: 1n, unit_snapshot: 'toman', status: 'pending',
      created_at: new Date(Number(january / 1000n)),
      payment_start_deadline: new Date(Number(january / 1000n) + 900_000),
    } });
    orders.push(id);
    return id;
  }
  async function session(owner, domain = 'user') {
    const token = randomBytes(32).toString('base64url');
    const data = domain === 'user' ? { user_id: owner } : { admin_id: owner };
    const row = await db.authSession.create({ data: {
      id: randomUUID(), ...data, domain, token_digest: createHash('sha256').update(token).digest(),
      created_at: new Date(Date.now() - 1000), expires_at: new Date(Date.now() + 120_000),
    } });
    return { id: row.id, admin_id: owner, token };
  }
  async function admin() {
    const id = randomUUID();
    await db.adminAccount.create({ data: { id, username_key: 'schedule-admin-' + id, password_hash: 'fixture' } });
    admins.push(id);
    return session(id, 'admin');
  }
  async function server() {
    const app = await startServer('127.0.0.1', 0, url.href);
    shutdown = app.shutdown;
    return 'http://127.0.0.1:' + app.server.address().port;
  }
  return { db, user, plan, order, session, admin, server };
}

async function period(tx, userId, position, start, end, data = {}) {
  const id = randomUUID();
  const from = start === null ? null : timestampFromUs(start);
  const to = end === null ? null : timestampFromUs(end);
  await tx.$executeRaw`
    INSERT INTO "SubscriptionPeriod" (id, user_id, queue_position, origin, starts_at, ends_at, duration_value, duration_unit,
      order_id, funding_attempt_id, funding_receipt_id)
    VALUES (${id}::uuid, ${userId}::uuid, ${BigInt(position)}, ${data.origin ?? 'manual'}::"SubscriptionPeriodOrigin",
      ${from}::timestamptz, ${to}::timestamptz, ${data.durationValue ?? 1}::integer, 'month',
      ${data.orderId ?? null}::uuid, ${data.attemptId ?? null}::uuid, ${data.receiptId ?? null}::uuid)
  `;
  return id;
}

async function timeline(db, userId) {
  return db.$queryRaw`
    SELECT id, queue_position AS position, origin, order_id, funding_attempt_id,
      (extract(epoch FROM starts_at) * 1000000)::bigint AS starts,
      (extract(epoch FROM ends_at) * 1000000)::bigint AS ends,
      (extract(epoch FROM first_started_at) * 1000000)::bigint AS first,
      paused_remaining_us AS remaining
    FROM "SubscriptionPeriod" WHERE user_id = ${userId}::uuid ORDER BY queue_position
  `;
}

async function funding(db, orderId) {
  const attemptId = randomUUID();
  await db.paymentAttempt.create({ data: {
    id: attemptId, order_id: orderId, status: 'confirmed', provider: 'fixture', merchant_scope: 'fixture',
    started_at: new Date(), verified_at: new Date(), verified_amount: 1n, verified_unit: 'toman',
  } });
  const receiptId = randomUUID();
  await db.paymentReceipt.create({ data: {
    id: receiptId, order_id: orderId, attempt_id: attemptId, provider: 'fixture', merchant_scope: 'fixture',
    receipt_ref: randomUUID(), amount: 1n, unit: 'toman', verified_at: new Date(), delivery_state: 'delivered',
  } });
  await db.subscriptionOrder.update({ where: { id: orderId }, data: {
    selected_attempt_id: attemptId, selected_receipt_id: receiptId, status: 'completed',
  } });
  return { origin: 'purchased', orderId, attemptId, receiptId };
}

test('manual periods precede a new purchase and later grants follow a queued purchase', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const plan = await f.plan();
  const purchased = await funding(f.db, await f.order(user, plan));
  // Place this account's fixtures in the future so the real-clock grant appends to them.
  const active = micros('2099-01-31T10:15:00Z') + 123n;
  const manual = micros('2099-02-28T10:15:00Z') + 123n;
  await period(f.db, user, 1, active - 86_400_000_000n, active);
  await period(f.db, user, 2, active, manual);
  await withUserLock(f.db, user, async tx => {
    assert.equal(await purchasedQueueCapacity(tx, user, active), 'available');
    const next = await planPurchasedPeriod(tx, user, active, 'one_month');
    assert.deepEqual(next, {
      status: 'scheduled', position: 3n, duration: month,
      startsAt: '2099-02-28T10:15:00.000123Z', endsAt: '2099-03-28T10:15:00.000123Z',
    });
    // Test fixture for the future delivery path. The planning service itself writes no purchase.
    assert.equal(await tx.subscriptionPeriod.count({ where: { user_id: user, origin: 'purchased' } }), 0);
    await period(tx, user, 3, manual, micros(next.endsAt) + 123n, purchased);
  });
  await withUserLock(f.db, user, async tx => {
    assert.deepEqual(await planPurchasedPeriod(tx, user, active, 'one_month'), { status: 'queue_full' });
    assert.equal(await purchasedQueueCapacity(tx, user, manual), 'available');
  });
  const results = await Promise.all(Array.from({ length: 3 }, () => appendManualPeriod(f.db, user, month)));
  assert.ok(results.every(result => result.status === 'appended'));
  const rows = await timeline(f.db, user);
  assert.deepEqual(rows.map(row => row.position), [1n, 2n, 3n, 4n, 5n, 6n]);
  assert.deepEqual(rows.map(row => row.origin), ['manual', 'manual', 'purchased', 'manual', 'manual', 'manual']);
  for (let index = 1; index < rows.length; index++) assert.equal(rows[index].starts, rows[index - 1].ends);
  assert.equal(rows[2].funding_attempt_id, purchased.attemptId);
});

test('purchased capacity serializes concurrent decisions under the account lock', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const plan = await f.plan();
  const candidates = [
    await funding(f.db, await f.order(user, plan)), await funding(f.db, await f.order(user, plan)),
  ];
  await period(f.db, user, 1, january, february);
  const outcomes = await Promise.all(candidates.map(candidate => withUserLock(f.db, user, async tx => {
    const next = await planPurchasedPeriod(tx, user, january, 'one_month');
    if (next.status === 'scheduled') await period(tx, user, next.position, february, march, candidate);
    return next.status;
  })));
  assert.deepEqual(outcomes.sort(), ['queue_full', 'scheduled']);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { user_id: user, origin: 'purchased' } }), 1);
});

test('block at the exact start, resume microseconds and rebuild later periods across repeated cycles', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const plan = await f.plan();
  const granted = await funding(f.db, await f.order(user, plan));
  const start = january + 123n;
  const end = february + 456n;
  await period(f.db, user, 1, start, end);
  await period(f.db, user, 2, end, march, granted);
  await period(f.db, user, 3, march, april);
  const original = await timeline(f.db, user);
  await withUserLock(f.db, user, tx => pauseSubscriptionPeriods(tx, user, start));
  let rows = await timeline(f.db, user);
  assert.deepEqual(rows.map(row => [row.starts, row.ends]), [[null, null], [null, null], [null, null]]);
  assert.equal(rows[0].first, start);
  assert.equal(rows[0].remaining, end - start);
  assert.equal(rows[1].first, null);
  assert.equal(rows[1].remaining, null);
  assert.equal(await withUserLock(f.db, user, tx => purchasedQueueCapacity(tx, user, start)), 'queue_full');

  const resume = micros('2026-01-10T00:00:00Z') + 789n;
  await withUserLock(f.db, user, tx => resumeSubscriptionPeriods(tx, user, resume));
  rows = await timeline(f.db, user);
  assert.equal(rows[0].starts, resume);
  assert.equal(rows[0].ends, resume + end - start);
  assert.equal(rows[0].first, start);
  assert.equal(rows[1].starts, rows[0].ends);
  assert.equal(timestampFromUs(rows[1].ends), '2026-03-10T00:00:00.001122Z');
  assert.equal(rows[2].starts, rows[1].ends);

  const blockAgain = resume + 1n;
  await withUserLock(f.db, user, tx => pauseSubscriptionPeriods(tx, user, blockAgain));
  const resumeAgain = blockAgain + 10_000n;
  await withUserLock(f.db, user, tx => resumeSubscriptionPeriods(tx, user, resumeAgain));
  const restored = await timeline(f.db, user);
  assert.equal(restored[0].ends - restored[0].starts, end - start - 1n);
  assert.equal(restored[0].first, start);
  assert.deepEqual(restored.map(({ id, position, origin, order_id, funding_attempt_id }) =>
    ({ id, position, origin, order_id, funding_attempt_id })), original.map(({ id, position, origin, order_id, funding_attempt_id }) =>
    ({ id, position, origin, order_id, funding_attempt_id })));
});

test('blocking before a future period starts preserves the full calendar term', async t => {
  const f = await fixture(t);
  const user = await f.user();
  await period(f.db, user, 1, february, march);
  await withUserLock(f.db, user, tx => pauseSubscriptionPeriods(tx, user, january));
  const [paused] = await timeline(f.db, user);
  assert.equal(paused.starts, null);
  assert.equal(paused.first, null);
  assert.equal(paused.remaining, null);
  const resume = micros('2026-01-31T00:00:00Z');
  await withUserLock(f.db, user, tx => resumeSubscriptionPeriods(tx, user, resume));
  const [restored] = await timeline(f.db, user);
  assert.equal(timestampFromUs(restored.ends), '2026-02-28T00:00:00.000000Z');
  assert.equal(restored.first, null);
});

test('admin lifecycle pauses periods, revokes sessions and keeps the first nonpayability reason', async t => {
  const f = await fixture(t);
  const { db } = f;
  const user = await f.user();
  const admin = await f.admin();
  const userSession = await f.session(user);
  const plan = await f.plan();
  const beforeBlock = await f.order(user, plan);
  const another = await f.order(user, plan);
  const confirmed = await funding(db, another);
  const first = micros(new Date(Date.now() - 60_000).toISOString());
  const end = micros(new Date(Date.now() + 600_000).toISOString());
  await period(db, user, 1, first, end, confirmed);
  await period(db, user, 2, end, end + 86_400_000_000n);
  assert.equal(await setUserBlocked(db, admin, user, true), 'updated');
  assert.ok((await db.authSession.findUniqueOrThrow({ where: { id: userSession.id } })).revoked_at);
  const paused = await timeline(db, user);
  assert.equal(paused[0].first, first);
  assert.ok(paused[0].remaining > 0n);
  assert.equal(paused[1].starts, null);
  const grant = await appendManualPeriod(db, user, month);
  assert.equal(grant.startsAt, null);
  assert.equal(grant.position, 3n);
  assert.equal(await setUserBlocked(db, admin, user, true), 'updated');
  assert.equal((await timeline(db, user))[0].remaining, paused[0].remaining);
  assert.equal(await setUserBlocked(db, admin, user, false), 'updated');
  const resumed = await timeline(db, user);
  assert.equal(resumed[0].ends - resumed[0].starts, paused[0].remaining);
  assert.equal(resumed[1].starts, resumed[0].ends);
  assert.equal(resumed[2].starts, resumed[1].ends);
  assert.ok((await db.authSession.findUniqueOrThrow({ where: { id: userSession.id } })).revoked_at);

  const beforePlan = await f.order(await f.user(), plan);
  const base = await f.server();
  for (const isActive of [false, true]) {
    const response = await fetch(base + '/admin/subscription-plans/' + plan, {
      method: 'PATCH', signal: AbortSignal.timeout(8000), body: JSON.stringify({ isActive }),
      headers: { Authorization: 'Bearer ' + admin.token, 'Content-Type': 'application/json' },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).isActive, isActive);
  }
  const stored = id => db.subscriptionOrder.findUniqueOrThrow({ where: { id } });
  assert.equal((await stored(beforeBlock)).nonpayable_reason, 'account_blocked');
  assert.equal((await stored(beforePlan)).nonpayable_reason, 'plan_deactivated');
  assert.equal((await stored(another)).nonpayable_reason, null);
  assert.equal((await db.paymentAttempt.findUniqueOrThrow({ where: { id: confirmed.attemptId } })).status, 'confirmed');
});

test('failed rescheduling rolls back account and previously rewritten periods', async t => {
  const f = await fixture(t);
  const { db } = f;
  const user = await f.user();
  const admin = await f.admin();
  await setUserBlocked(db, admin, user, true);
  await period(db, user, 1, null, null);
  // This value fits the storage type but its calendar end exceeds the supported instant range.
  await period(db, user, 2, null, null, { durationValue: 2_147_483_647 });
  const pending = await timeline(db, user);
  await assert.rejects(setUserBlocked(db, admin, user, false), RangeError);
  assert.equal((await db.userAccount.findUniqueOrThrow({ where: { id: user } })).status, 'blocked');
  assert.deepEqual(await timeline(db, user), pending);
});
