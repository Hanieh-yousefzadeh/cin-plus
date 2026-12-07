import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setUserBlocked } from '../dist/admin-users/service.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { startServer } from '../dist/server.js';
import { createSubscriptionOrder } from '../dist/subscription-orders/service.js';

const maxPrice = 9_223_372_036_854_775_807n;

async function fixture(t) {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash);
  const db = getDatabase(url.href);
  const users = [], admins = [], plans = [];
  let shutdown;
  t.after(async () => {
    try {
      const userIds = { in: users };
      const orders = await db.subscriptionOrder.findMany({ where: { user_id: userIds }, select: { id: true } });
      const orderIds = { in: orders.map(({ id }) => id) };
      await db.subscriptionPeriod.deleteMany({ where: { user_id: userIds } });
      await db.idempotencyRecord.deleteMany({ where: { scope_key: userIds } });
      await db.$transaction(async tx => {
        // Only fixture orders are removed. Their delivered funding cannot be detached.
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.paymentReceipt.deleteMany({ where: { order_id: orderIds } });
        await tx.paymentAttempt.deleteMany({ where: { order_id: orderIds } });
        await tx.subscriptionOrder.deleteMany({ where: { id: orderIds } });
      });
      await db.subscriptionPlan.deleteMany({ where: { id: { in: plans } } });
      await db.authSession.deleteMany({ where: { OR: [{ user_id: userIds }, { admin_id: { in: admins } }] } });
      await db.adminAccount.deleteMany({ where: { id: { in: admins } } });
      await db.userAccount.deleteMany({ where: { id: userIds, deleted_at: null } });
      await db.$transaction(async tx => {
        // The isolated Compose role can clean up only this test's soft-deleted fixtures.
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.userAccount.deleteMany({ where: { id: userIds, deleted_at: { not: null } } });
      });
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });

  async function session(owner, domain = 'user', options = {}) {
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID();
    await db.authSession.create({ data: {
      id, domain, ...(domain === 'admin' ? { admin_id: owner } : { user_id: owner }),
      token_digest: createHash('sha256').update(token).digest(),
      created_at: new Date(Date.now() - 60_000), expires_at: new Date(Date.now() + 120_000), ...options,
    } });
    return { id, token, ...(domain === 'admin' ? { admin_id: owner } : { user_id: owner }) };
  }
  async function user(extra = {}) {
    const id = randomUUID();
    await db.userAccount.create({ data: {
      id, username_key: 'order-' + id, mobile_key: id, registered_email_key: id + '@example.test',
      mobile_verified_at: new Date(), password_hash: 'fixture', status: 'active', ...extra,
    } });
    users.push(id);
    return session(id);
  }
  async function admin() {
    const id = randomUUID();
    await db.adminAccount.create({ data: { id, username_key: 'order-admin-' + id, password_hash: 'fixture' } });
    admins.push(id);
    return session(id, 'admin');
  }
  async function plan(extra = {}) {
    const id = randomUUID();
    await db.subscriptionPlan.create({ data: {
      id, name: 'طرح آزمایشی', term: 'three_months', price_toman: maxPrice, is_active: true, ...extra,
    } });
    plans.push(id);
    return id;
  }
  async function start() {
    const app = await startServer('127.0.0.1', 0, url.href);
    shutdown = app.shutdown;
    return async function call(path, token, body, key, method = 'POST') {
      const response = await fetch('http://127.0.0.1:' + app.server.address().port + path, {
        method, signal: AbortSignal.timeout(10_000),
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(key === undefined ? {} : { 'Idempotency-Key': key }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json(), cacheControl: response.headers.get('cache-control') };
    };
  }
  async function counts(owner) {
    return Promise.all([
      db.subscriptionOrder.count({ where: { user_id: owner } }),
      db.idempotencyRecord.count({ where: { scope_key: owner } }),
      db.subscriptionPeriod.count({ where: { user_id: owner } }),
      db.paymentAttempt.count({ where: { order: { user_id: owner } } }),
    ]);
  }
  return { db, user, admin, plan, start, session, counts };
}

const ordersPath = '/me/subscription-orders';

test('subscription order HTTP creates exact snapshots, scopes idempotency and serializes concurrent requests', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const other = await f.user();
  const firstPlan = await f.plan();
  const secondPlan = await f.plan({ price_toman: 350_000n, term: 'one_year' });
  const call = await f.start();
  const request = (planId, key, actor = user) => call(ordersPath, actor.token, { planId }, key);

  assert.equal((await request(firstPlan)).status, 400);
  assert.equal((await request(firstPlan, 'malformed')).status, 400);
  assert.equal((await call(ordersPath, user.token, { planId: firstPlan, priceToman: '1' }, randomUUID())).status, 400);
  assert.deepEqual(await f.counts(user.user_id), [0, 0, 0, 0]);

  const key = randomUUID();
  const responses = await Promise.all(Array.from({ length: 4 }, () => request(firstPlan, key)));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 200, 200, 201]);
  const receipt = responses.find(({ status }) => status === 201).body;
  for (const response of responses) {
    assert.deepEqual(response.body, receipt);
    assert.equal(response.cacheControl, 'no-store');
  }
  assert.equal(receipt.planName, 'طرح آزمایشی');
  assert.equal(receipt.planId, firstPlan);
  assert.equal(receipt.term, 'three_months');
  assert.equal(receipt.priceToman, maxPrice.toString());
  assert.equal(receipt.unit, 'toman');
  assert.equal(receipt.status, 'pending');
  assert.equal(Date.parse(receipt.paymentStartDeadline) - Date.parse(receipt.createdAt), 900_000);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: receipt.id } })).amount_snapshot, maxPrice);
  assert.deepEqual(await f.counts(user.user_id), [1, 1, 0, 0]);

  const normalized = await request(firstPlan.toUpperCase(), key.toUpperCase());
  assert.equal(normalized.status, 200);
  assert.deepEqual(normalized.body, receipt);
  assert.equal((await request(secondPlan, key)).status, 409);

  const otherResult = await request(firstPlan, key, other);
  assert.equal(otherResult.status, 201);
  assert.notEqual(otherResult.body.id, receipt.id);
  assert.deepEqual(await f.counts(other.user_id), [1, 1, 0, 0]);

  const different = randomUUID();
  const race = await Promise.all([request(firstPlan, different), request(secondPlan, different)]);
  assert.deepEqual(race.map(({ status }) => status).sort(), [201, 409]);
  assert.deepEqual(await f.counts(user.user_id), [2, 2, 0, 0]);

  await f.db.subscriptionPlan.update({ where: { id: firstPlan }, data: { name: 'ویرایش', price_toman: 1n, term: 'one_month' } });
  assert.deepEqual((await request(firstPlan, key)).body, receipt);
});

test('subscription order HTTP rejects ineligible sessions and checks purchased capacity without reserving it', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const blocked = await f.user({ status: 'blocked', blocked_at: new Date() });
  const deleted = await f.user({ status: 'deleted', deleted_at: new Date() });
  const admin = await f.admin();
  const expired = await f.session(user.user_id, 'user', { expires_at: new Date(Date.now() - 1000) });
  const planId = await f.plan();
  const inactive = await f.plan({ is_active: false });
  const call = await f.start();
  const request = (token, id = planId) => call(ordersPath, token, { planId: id }, randomUUID());
  for (const token of [undefined, blocked.token, deleted.token, admin.token, expired.token]) {
    assert.equal((await request(token)).status, 401);
  }
  assert.equal((await request(user.token, inactive)).status, 409);
  assert.equal((await request(user.token, randomUUID())).status, 404);
  assert.deepEqual(await f.counts(user.user_id), [0, 0, 0, 0]);
  assert.deepEqual(await f.counts(blocked.user_id), [0, 0, 0, 0]);
  assert.deepEqual(await f.counts(deleted.user_id), [0, 0, 0, 0]);

  const future = new Date(Date.now() + 86_400_000);
  const after = new Date(future.getTime() + 31 * 86_400_000);
  await f.db.subscriptionPeriod.create({ data: {
    id: randomUUID(), user_id: user.user_id, origin: 'manual', queue_position: 1n, duration_value: 1,
    duration_unit: 'month', starts_at: future, ends_at: after,
  } });
  const purchase = await request(user.token);
  assert.equal(purchase.status, 201);
  assert.deepEqual(await f.counts(user.user_id), [1, 1, 1, 0]);

  // Future payment delivery is represented only by fixtures.
  const attempt = await f.db.paymentAttempt.create({ data: {
    id: randomUUID(), order_id: purchase.body.id, provider: 'fixture', merchant_scope: 'fixture',
    status: 'confirmed', started_at: new Date(), verified_at: new Date(), verified_amount: maxPrice, verified_unit: 'toman',
  } });
  const receipt = await f.db.paymentReceipt.create({ data: {
    id: randomUUID(), order_id: purchase.body.id, attempt_id: attempt.id, provider: 'fixture', merchant_scope: 'fixture',
    receipt_ref: randomUUID(), amount: maxPrice, unit: 'toman', verified_at: new Date(), delivery_state: 'delivered',
  } });
  await f.db.subscriptionOrder.update({ where: { id: purchase.body.id }, data: {
    selected_attempt_id: attempt.id, selected_receipt_id: receipt.id, status: 'completed',
  } });
  await f.db.subscriptionPeriod.create({ data: {
    id: randomUUID(), user_id: user.user_id, origin: 'purchased', queue_position: 2n, duration_value: 3,
    duration_unit: 'month', order_id: purchase.body.id, funding_attempt_id: attempt.id, funding_receipt_id: receipt.id, starts_at: after,
    ends_at: new Date(after.getTime() + 90 * 86_400_000),
  } });
  const full = await request(user.token);
  assert.equal(full.status, 409);
  assert.match(full.body.error, /queue is full/);
  assert.deepEqual(await f.counts(user.user_id), [1, 1, 2, 1]);
});

test('subscription order replay survives plan deactivation and requires a new session after unblocking', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const call = await f.start();
  const key = randomUUID();
  const request = (token = user.token, requestKey = key) => call(ordersPath, token, { planId }, requestKey);
  const original = await request();
  assert.equal(original.status, 201);
  const deactivate = await call('/admin/subscription-plans/' + planId, admin.token, { isActive: false }, undefined, 'PATCH');
  assert.equal(deactivate.status, 200);
  const replay = await request();
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, original.body);
  assert.equal((await request(user.token, randomUUID())).status, 409);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  for (const requestKey of [key, randomUUID()]) assert.equal((await request(user.token, requestKey)).status, 401);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  assert.equal((await request()).status, 401);
  const fresh = await f.session(user.user_id);
  const restored = await request(fresh.token);
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body, original.body);
  const order = await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: original.body.id } });
  assert.equal(order.nonpayable_reason, 'plan_deactivated');
  assert.deepEqual(await f.counts(user.user_id), [1, 1, 0, 0]);
});

test('subscription order transaction revalidates the session and rolls back both records on completion failure', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const planId = await f.plan();
  const key = randomUUID();
  const revoked = await f.session(user.user_id, 'user', { revoked_at: new Date() });
  await assert.rejects(createSubscriptionOrder(f.db, revoked, { planId, key }), { status: 401 });
  assert.deepEqual(await f.counts(user.user_id), [0, 0, 0, 0]);

  const faultedDatabase = {
    $transaction(run, options) {
      return f.db.$transaction(async tx => {
        const brokenWrite = new Proxy(tx.idempotencyRecord, {
          get(target, key, receiver) {
            if (key !== 'update') return Reflect.get(target, key, receiver);
            return async args => {
              assert.equal(await tx.subscriptionOrder.count({ where: { user_id: user.user_id } }), 1);
              assert.equal(await tx.idempotencyRecord.count({ where: { scope_key: user.user_id } }), 1);
              // Force the database to reject completion via the actual order foreign key.
              return target.update({ ...args, data: { ...args.data, order_id: randomUUID() } });
            };
          },
        });
        return run(new Proxy(tx, {
          get(target, key, receiver) {
            return key === 'idempotencyRecord' ? brokenWrite : Reflect.get(target, key, receiver);
          },
        }));
      }, options);
    },
  };
  await assert.rejects(createSubscriptionOrder(faultedDatabase, user, { planId, key }), { code: 'P2003' });
  assert.deepEqual(await f.counts(user.user_id), [0, 0, 0, 0]);
  assert.equal((await createSubscriptionOrder(f.db, user, { planId, key })).created, true);
  assert.deepEqual(await f.counts(user.user_id), [1, 1, 0, 0]);
});
