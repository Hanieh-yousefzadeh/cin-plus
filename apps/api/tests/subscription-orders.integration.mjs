import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setUserBlocked } from '../dist/admin-users/service.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { createApp } from '../dist/app.js';
import { startHttpServer, startServer } from '../dist/server.js';
import { paymentGatewayFromEnvironment } from '../dist/subscription-payments/gateway.js';
import { startSubscriptionPayment } from '../dist/subscription-payments/service.js';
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
  async function start(gateway) {
    const app = gateway
      ? await startHttpServer('127.0.0.1', 0,
        createApp(undefined, undefined, undefined, undefined, undefined, undefined, gateway), disconnectDatabase)
      : await startServer('127.0.0.1', 0, url.href);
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

const paymentsPath = orderId => ordersPath + '/' + orderId + '/payment-attempts';
const mockGateway = () => paymentGatewayFromEnvironment({ NODE_ENV: 'test', SUBSCRIPTION_PAYMENT_GATEWAY: 'mock' });

async function purchaseOrder(f, user, planId) {
  const { order } = await createSubscriptionOrder(f.db, user, { planId, key: randomUUID() });
  return order;
}

test('payment HTTP authenticates owners, validates input and replays a normalized key without another attempt', async t => {
  const f = await fixture(t);
  const gateway = mockGateway();
  const calls = [];
  const call = await f.start({ ...gateway, createSession(input) {
    calls.push(input);
    return gateway.createSession(input);
  } });
  const user = await f.user();
  const outsider = await f.user();
  const admin = await f.admin();
  const expired = await f.session(user.user_id, 'user', { expires_at: new Date(Date.now() - 1000) });
  const revoked = await f.session(user.user_id, 'user', { revoked_at: new Date() });
  const planId = await f.plan();
  const first = await purchaseOrder(f, user, planId);
  const second = await purchaseOrder(f, user, planId);
  const path = paymentsPath(first.id);
  const key = randomUUID();

  for (const token of [undefined, admin.token, expired.token, revoked.token]) {
    assert.equal((await call(path, token, undefined, key)).status, 401);
  }
  assert.equal((await call(path, outsider.token, undefined, key)).status, 404);
  assert.equal((await call(path, user.token, undefined)).status, 400);
  assert.equal((await call(path, user.token, undefined, 'invalid')).status, 400);
  assert.equal((await call(path, user.token, { amount: 1 }, key)).status, 400);
  assert.equal((await call(path + '?amount=1', user.token, undefined, key)).status, 400);
  assert.equal((await call(paymentsPath('invalid'), user.token, undefined, key)).status, 400);
  assert.equal(calls.length, 0);

  const result = await call(path, user.token, undefined, key);
  assert.equal(result.status, 201);
  assert.equal(result.cacheControl, 'no-store');
  assert.equal(result.body.orderId, first.id);
  assert.equal(result.body.status, 'in_progress');
  assert.equal(result.body.checkoutUrl, 'https://checkout.cin-plus.test/payment/' + result.body.id);
  assert.deepEqual(Object.keys(result.body).sort(), ['checkoutUrl', 'id', 'orderId', 'startedAt', 'status']);
  const replay = await call(paymentsPath(first.id.toUpperCase()), user.token, undefined, key.toUpperCase());
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, result.body);
  assert.equal((await call(paymentsPath(second.id), user.token, undefined, key)).status, 409);
  assert.equal((await call(path, user.token, undefined, randomUUID())).status, 409);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].attemptId, result.body.id);
  assert.equal(calls[0].amountToman, maxPrice);
  const saved = await f.db.idempotencyRecord.findFirstOrThrow({
    where: { scope_key: user.user_id, operation: 'start_subscription_payment', request_key: key },
    include: { paymentAttempt: true },
  });
  assert.equal(saved.paymentAttempt.id, result.body.id);
  assert.equal(saved.order_id, first.id);
  assert.ok(saved.paymentAttempt.dispatch_claimed_at instanceof Date);
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: first.id } }), 0);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: first.id } })).status, 'pending');
});

test('payment dispatch claims survive concurrent replay, never resend an uncertain session and allow parallel orders', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const planId = await f.plan();
  const first = await purchaseOrder(f, user, planId);
  const second = await purchaseOrder(f, user, planId);
  const third = await purchaseOrder(f, user, planId);
  const key = randomUUID();
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  const ids = [];
  const gateway = mockGateway();
  const adapter = { ...gateway, async createSession(input) {
    ids.push(input.attemptId);
    if (ids.length === 1) {
      const persisted = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: input.attemptId } });
      assert.ok(persisted.dispatch_claimed_at);
      assert.equal(await f.db.idempotencyRecord.count({ where: { payment_attempt_id: input.attemptId } }), 1);
      waiting.resolve(input.attemptId);
      await release.promise;
      // Simulate provider accepting the session but losing its response.
      throw new Error('Private provider details');
    }
    return gateway.createSession(input);
  } };
  const call = await f.start(adapter);
  const request = (order, requestKey) => call(paymentsPath(order.id), user.token, undefined, requestKey);
  const pending = request(first, key);
  try {
    const firstId = await Promise.race([waiting.promise, pending.then(result => {
      throw new Error('Dispatch was not reached: ' + result.status);
    })]);
    const replies = await Promise.all([request(first, key), request(first, randomUUID()), request(second, randomUUID())]);
    assert.deepEqual(replies.map(value => value.status), [200, 409, 201]);
    assert.equal(replies[0].body.id, firstId);
    assert.equal(replies[0].body.status, 'unknown');
    assert.equal(replies[0].body.checkoutUrl, null);
    assert.equal(ids.length, 2);
    release.resolve();
    const uncertain = await pending;
    assert.equal(uncertain.status, 201);
    assert.equal(uncertain.body.status, 'unknown');
    assert.equal(uncertain.body.checkoutUrl, null);
    assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: firstId } })).status, 'unknown');
    assert.equal((await request(first, key)).body.id, firstId);
    assert.equal((await request(first, randomUUID())).status, 409);
    assert.equal(ids.length, 2);

    const differentKeys = await Promise.all(Array.from({ length: 3 }, () => request(third, randomUUID())));
    assert.deepEqual(differentKeys.map(value => value.status).sort(), [201, 409, 409]);
    assert.equal(ids.length, 3);
  } finally {
    release.resolve();
    await pending;
  }
});

test('timeout remains unknown even if the abort handler reports a definitive rejection', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const key = randomUUID();
  const late = Promise.withResolvers();
  let signal;
  let dispatches = 0;
  const call = await f.start({ ...mockGateway(), createSession(input) {
    signal = input.signal;
    signal.addEventListener('abort', () => late.resolve({ kind: 'rejected' }), { once: true });
    dispatches++;
    return late.promise;
  } });
  const path = paymentsPath(order.id);
  const result = await call(path, user.token, undefined, key);
  assert.equal(result.status, 201);
  assert.equal(result.body.status, 'unknown');
  assert.ok(signal.aborted);
  const replay = await call(path, user.token, undefined, key);
  assert.deepEqual(replay.body, result.body);
  assert.equal((await call(path, user.token, undefined, randomUUID())).status, 409);
  assert.equal(dispatches, 1);
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: result.body.id } })).gateway_ref, null);
});

test('terminal attempts can be retried while order expiration, plan deactivation and blocked sessions prevent new starts', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const expiring = await purchaseOrder(f, user, planId);
  const gateway = mockGateway();
  let dispatches = 0;
  const call = await f.start({ ...gateway, async createSession(input) {
    if (++dispatches === 1) return { kind: 'rejected' };
    return gateway.createSession(input);
  } });
  const retryKey = randomUUID();
  const rejected = await call(paymentsPath(order.id), user.token, undefined, retryKey);
  assert.equal(rejected.status, 201);
  assert.equal(rejected.body.status, 'failed');
  assert.deepEqual((await call(paymentsPath(order.id), user.token, undefined, retryKey)).body, rejected.body);
  const nextKey = randomUUID();
  const next = await call(paymentsPath(order.id), user.token, undefined, nextKey);
  assert.equal(next.status, 201);
  assert.notEqual(next.body.id, rejected.body.id);
  assert.equal(next.body.status, 'in_progress');

  const expiredCreated = new Date(Date.now() - 960_000);
  const elapsed = { created_at: expiredCreated, payment_start_deadline: new Date(expiredCreated.getTime() + 900_000) };
  await f.db.subscriptionOrder.update({ where: { id: expiring.id }, data: elapsed });
  assert.match((await call(paymentsPath(expiring.id), user.token, undefined, randomUUID())).body.error, /expired/);
  await f.db.subscriptionOrder.update({ where: { id: order.id }, data: elapsed });
  assert.deepEqual((await call(paymentsPath(order.id), user.token, undefined, nextKey)).body, next.body);

  const inactiveOrder = await purchaseOrder(f, user, planId);
  const changePlan = isActive => call('/admin/subscription-plans/' + planId, admin.token, { isActive }, undefined, 'PATCH');
  assert.equal((await changePlan(false)).status, 200);
  assert.equal((await call(paymentsPath(inactiveOrder.id), user.token, undefined, randomUUID())).status, 409);
  assert.equal((await changePlan(true)).status, 200);
  assert.equal((await call(paymentsPath(inactiveOrder.id), user.token, undefined, randomUUID())).status, 409);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  assert.equal((await call(paymentsPath(order.id), user.token, undefined, nextKey)).status, 401);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  const fresh = await f.session(user.user_id);
  assert.deepEqual((await call(paymentsPath(order.id), fresh.token, undefined, nextKey)).body, next.body);
  assert.equal(dispatches, 2);
});

test('payment attempt reservation rolls back on idempotency ownership failure and an unconfigured gateway cannot reserve', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const other = await purchaseOrder(f, user, planId);
  const key = randomUUID();
  const mock = mockGateway();
  let dispatches = 0;
  const adapter = { ...mock, createSession(input) {
    dispatches++;
    return mock.createSession(input);
  } };
  await assert.rejects(startSubscriptionPayment(f.db, user, { orderId: order.id, key }), { status: 503 });
  const faultedDatabase = {
    $transaction(run, options) {
      return f.db.$transaction(tx => run(new Proxy(tx, {
        get(target, name, receiver) {
          if (name !== 'idempotencyRecord') return Reflect.get(target, name, receiver);
          return new Proxy(target.idempotencyRecord, {
            get(delegate, method, delegateReceiver) {
              if (method !== 'create') return Reflect.get(delegate, method, delegateReceiver);
              return async args => {
                assert.equal(await tx.paymentAttempt.count({ where: { order_id: order.id } }), 1);
                return delegate.create({ ...args, data: { ...args.data, order_id: other.id } });
              };
            },
          });
        },
      })), options);
    },
  };
  await assert.rejects(startSubscriptionPayment(faultedDatabase, user, { orderId: order.id, key }, adapter), { code: 'P2003' });
  assert.equal(dispatches, 0);
  assert.equal(await f.db.paymentAttempt.count({ where: { order_id: order.id } }), 0);
  assert.equal(await f.db.idempotencyRecord.count({ where: { scope_key: user.user_id, request_key: key } }), 0);
  assert.equal((await startSubscriptionPayment(f.db, user, { orderId: order.id, key }, adapter)).created, true);
  assert.equal(dispatches, 1);
});

test('gateway acceptance followed by a lost persistence result never redispatches the claimed attempt', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const request = { orderId: order.id, key: randomUUID() };
  const mock = mockGateway();
  let dispatches = 0;
  const adapter = { ...mock, createSession(input) {
    dispatches++;
    return mock.createSession(input);
  } };
  const crash = new Error('Lost connection after gateway accepted the session');
  const db = {
    $transaction: f.db.$transaction.bind(f.db),
    paymentAttempt: { updateMany() { throw crash; } },
  };
  await assert.rejects(startSubscriptionPayment(db, user, request, adapter), error => error === crash);
  const call = await f.start(adapter);
  const replay = await call(paymentsPath(order.id), user.token, undefined, request.key);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.status, 'unknown');
  assert.equal(replay.body.checkoutUrl, null);
  assert.equal((await call(paymentsPath(order.id), user.token, undefined, randomUUID())).status, 409);
  const row = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: replay.body.id } });
  assert.ok(row.dispatch_claimed_at);
  assert.equal(row.gateway_ref, null);
  assert.equal(dispatches, 1);
});

test('payment checks current queue capacity and preserves the in-flight session after invalidation', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const filledOrder = await purchaseOrder(f, user, planId);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const mock = mockGateway();
  const adapter = { ...mock, async createSession(input) {
    entered.resolve();
    await release.promise;
    return mock.createSession(input);
  } };
  const call = await f.start(adapter);
  const path = paymentsPath(order.id);

  const funding = await f.db.paymentAttempt.create({ data: {
    id: randomUUID(), order_id: filledOrder.id, provider: 'fixture', merchant_scope: 'fixture',
    status: 'confirmed', started_at: new Date(),
  } });
  const receipt = await f.db.paymentReceipt.create({ data: {
    id: randomUUID(), order_id: filledOrder.id, attempt_id: funding.id, provider: 'fixture', merchant_scope: 'fixture',
    receipt_ref: randomUUID(), amount: maxPrice, unit: 'toman', verified_at: new Date(), delivery_state: 'delivered',
  } });
  await f.db.subscriptionOrder.update({ where: { id: filledOrder.id }, data: {
    selected_attempt_id: funding.id, selected_receipt_id: receipt.id, status: 'completed',
  } });
  const queued = await f.db.subscriptionPeriod.create({ data: {
    id: randomUUID(), user_id: user.user_id, origin: 'purchased', queue_position: 1n,
    duration_value: 3, duration_unit: 'month', order_id: filledOrder.id,
    funding_attempt_id: funding.id, funding_receipt_id: receipt.id,
    starts_at: new Date('2099-01-01'), ends_at: new Date('2099-04-01'),
  } });
  const key = randomUUID();
  const full = await call(path, user.token, undefined, key);
  assert.equal(full.status, 409);
  assert.match(full.body.error, /queue is full/);
  assert.equal(await f.db.paymentAttempt.count({ where: { order_id: order.id } }), 0);
  await f.db.subscriptionPeriod.update({ where: { id: queued.id }, data: {
    starts_at: new Date('2000-01-01'), ends_at: new Date('2000-04-01'),
  } });

  const pending = call(path, user.token, undefined, key);
  try {
    await Promise.race([entered.promise, pending.then(result => {
      throw new Error('Dispatch was not reached: ' + result.status);
    })]);
    const expiredCreated = new Date(Date.now() - 960_000);
    await f.db.subscriptionOrder.update({ where: { id: order.id }, data: {
      created_at: expiredCreated, payment_start_deadline: new Date(expiredCreated.getTime() + 900_000),
    } });
    assert.equal((await call('/admin/subscription-plans/' + planId, admin.token, { isActive: false }, undefined, 'PATCH')).status, 200);
    release.resolve();
    const result = await pending;
    assert.equal(result.status, 201);
    assert.equal(result.body.status, 'in_progress');
    const saved = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: result.body.id } });
    assert.equal(saved.gateway_ref, saved.id);
    assert.ok(saved.plan_review_required_at);
    assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);
    assert.equal((await call(path, user.token, undefined, randomUUID())).status, 409);
  } finally {
    release.resolve();
    await pending;
  }
});
