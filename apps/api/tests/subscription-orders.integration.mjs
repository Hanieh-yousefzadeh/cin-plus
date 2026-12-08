import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setUserBlocked } from '../dist/admin-users/service.js';
import { synchronizeReceiptRefunds } from '../dist/finance/refunds.js';
import { appendManualPeriod, hasActiveSubscription } from '../dist/subscription-periods/service.js';
import { dispatchFinancialSms, enqueueFinancialSms } from '../dist/finance/sms.js';
import { durableMockStore } from '../dist/subscription-payments/mock-store.js';
import { claimPaymentVerification, reconcileNextPayment, resumeEligiblePayments, runPaymentWorker } from '../dist/subscription-payments/worker.js';
import { setTimeout as pause } from 'node:timers/promises';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { createApp } from '../dist/app.js';
import { startHttpServer, startServer } from '../dist/server.js';
import { mockPaymentSandbox, paymentGatewayFromEnvironment } from '../dist/subscription-payments/gateway.js';
import { verifySubscriptionPayment } from '../dist/subscription-payments/verification.js';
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
      await db.financialSms.deleteMany({ where: { receipt: { order_id: orderIds } } });
      await db.idempotencyRecord.deleteMany({ where: { scope_key: userIds } });
      await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.financialAdminAction.deleteMany({ where: { order_id: orderIds } });
        await tx.manualSubscriptionAction.deleteMany({ where: { period: { user_id: userIds } } });
      });
      await db.subscriptionPeriod.deleteMany({ where: { user_id: userIds } });
      await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.paymentRefundEvidence.deleteMany({ where: { receipt: { order_id: orderIds } } });
        await tx.paymentRefund.deleteMany({ where: { receipt: { order_id: orderIds } } });
      });
      await db.supportConversation.deleteMany({ where: { owner_user_id: userIds } });
      await db.mockPaymentSession.deleteMany({ where: { order_id: orderIds } });
      await db.paymentReceiptConflict.deleteMany({ where: { OR: [
        { observed_order_id: orderIds }, { existingReceipt: { order_id: orderIds } },
      ] } });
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
      const responseType = response.headers.get('content-type');
      const bodyResult = responseType?.includes('application/json') ? await response.json() : await response.text();
      return { status: response.status, body: bodyResult, cacheControl: response.headers.get('cache-control') };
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

const manualPath = (user, operation = 'grants') => '/admin/users/' + user.user_id + '/subscription-' + operation;
const manualInput = { duration: { value: 1, unit: 'month' }, reason: 'اعطای دوره با تأیید مدیر' };
const readPeriods = (f, user) => f.db.subscriptionPeriod.findMany({
  where: { user_id: user.user_id }, orderBy: { queue_position: 'asc' },
});

test('manual subscription grant requires Super Admin, a valid duration and a reason and records an immutable audit', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const other = await f.user();
  const admin = await f.admin();
  const call = await f.start();
  const post = (body, token = admin.token, key = randomUUID()) => call(manualPath(user), token, body, key);
  for (const token of ['', user.token]) assert.equal((await post(manualInput, token)).status, 401);
  const revokedAdmin = await f.session(admin.admin_id, 'admin', { revoked_at: new Date() });
  assert.equal((await post(manualInput, revokedAdmin.token)).status, 401);
  for (const body of [
    { duration: manualInput.duration }, { ...manualInput, reason: '  ' }, { ...manualInput, reason: 'x'.repeat(1001) },
    { ...manualInput, duration: { value: 0, unit: 'month' } },
    { ...manualInput, duration: { value: 1.5, unit: 'year' } },
    { ...manualInput, duration: { value: 1, unit: 'day' } },
    { ...manualInput, duration: { value: 2147483647, unit: 'year' } },
    { ...manualInput, startsAt: new Date().toISOString() },
  ]) assert.equal((await post(body)).status, 400);
  assert.equal((await post(manualInput, admin.token, 'invalid')).status, 400);
  assert.equal((await call(manualPath({ user_id: randomUUID() }), admin.token, manualInput, randomUUID())).status, 404);
  await f.db.userAccount.update({ where: { id: other.user_id }, data: { status: 'deleted', deleted_at: new Date() } });
  assert.equal((await call(manualPath(other), admin.token, manualInput, randomUUID())).status, 409);
  const ticketId = randomUUID();
  await f.db.supportConversation.create({ data: { id: ticketId, owner_user_id: user.user_id } });
  const unrelatedTicket = randomUUID();
  await f.db.supportConversation.create({ data: { id: unrelatedTicket, owner_user_id: other.user_id } });
  assert.equal((await post({ ...manualInput, ticketId: unrelatedTicket })).status, 409);
  assert.equal((await readPeriods(f, user)).length, 0);
  const result = await post({ ...manualInput, reason: '  ' + manualInput.reason + '  ', ticketId });
  assert.equal(result.status, 201);
  assert.equal(result.cacheControl, 'no-store');
  const [period] = await readPeriods(f, user);
  assert.equal(period.id, result.body.periodId);
  assert.equal(period.origin, 'manual');
  assert.equal(period.order_id, null);
  assert.equal(period.funding_receipt_id, null);
  assert.equal(period.starts_at.toISOString(), period.admin_approved_at.toISOString());
  assert.ok(period.ends_at > period.starts_at);
  assert.deepEqual(Object.keys(result.body), ['periodId', 'userId', 'operation', 'duration', 'startsAt', 'endsAt']);
  const audit = await f.db.manualSubscriptionAction.findUniqueOrThrow({ where: { period_id: period.id } });
  assert.equal(audit.admin_id, admin.admin_id);
  assert.equal(audit.operation, 'grant');
  assert.equal(audit.reason, manualInput.reason);
  assert.equal(audit.ticket_id, ticketId);
  assert.ok(audit.created_at >= period.admin_approved_at);
  assert.deepEqual(audit.result, result.body);
  for (const write of [
    () => f.db.$executeRaw`UPDATE "ManualSubscriptionAction" SET reason = 'other' WHERE period_id = ${period.id}::uuid`,
    () => f.db.$executeRaw`DELETE FROM "ManualSubscriptionAction" WHERE period_id = ${period.id}::uuid`,
  ]) await assert.rejects(write(), error => error.meta?.driverAdapterError?.cause?.originalCode === '23514');
});

test('manual subscription extensions append behind active and queued purchases and serialize concurrent HTTP requests', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  for (let index = 0; index < 2; index++) {
    const attempt = await dispatched(f, user, await purchaseOrder(f, user, planId));
    assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'delivered');
  }
  const before = await readPeriods(f, user);
  assert.ok(before[0].starts_at <= new Date() && before[1].starts_at > new Date());
  const call = await f.start();
  const post = key => call(manualPath(user, 'extensions'), admin.token, manualInput, key);
  const key = randomUUID();
  const concurrent = await Promise.all([post(key), post(key), post(randomUUID())]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 201, 201]);
  assert.deepEqual(concurrent[0].body, concurrent[1].body);
  assert.notEqual(concurrent[1].body.periodId, concurrent[2].body.periodId);
  const changed = await call(manualPath(user), admin.token, manualInput, key);
  assert.equal(changed.status, 409);
  const after = await readPeriods(f, user);
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(after.map(period => period.queue_position), [1n, 2n, 3n, 4n]);
  assert.deepEqual(after.slice(2).map(period => period.origin), ['manual', 'manual']);
  for (let index = 1; index < after.length; index++) {
    assert.equal(after[index].starts_at.getTime(), after[index - 1].ends_at.getTime());
  }
  const audit = await f.db.manualSubscriptionAction.findMany({ where: { period: { user_id: user.user_id } } });
  assert.equal(audit.length, 2);
  assert.ok(audit.every(row => row.operation === 'extend' && row.admin_id === admin.admin_id && row.reason === manualInput.reason));
});

test('manual subscription grant for a blocked account retains its full term and does not consume purchased capacity', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const call = await f.start();
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  const grant = await call(manualPath(user), admin.token, manualInput, randomUUID());
  assert.equal(grant.status, 201);
  assert.equal(grant.body.startsAt, null);
  assert.equal(grant.body.endsAt, null);
  assert.equal(await hasActiveSubscription(f.db, user.user_id, BigInt(Date.now()) * 1000n), false);
  const [held] = await readPeriods(f, user);
  assert.equal(held.paused_remaining_us, null);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  const [resumed] = await readPeriods(f, user);
  assert.equal(resumed.id, held.id);
  assert.ok(resumed.starts_at >= held.admin_approved_at);
  const [term] = await f.db.$queryRaw`
    SELECT ends_at AT TIME ZONE 'Asia/Tehran' = (starts_at AT TIME ZONE 'Asia/Tehran') + interval '1 month' AS preserved
    FROM "SubscriptionPeriod" WHERE id = ${held.id}::uuid
  `;
  assert.equal(term.preserved, true);
  assert.equal((await f.db.manualSubscriptionAction.findUniqueOrThrow({ where: { period_id: held.id } })).result.startsAt, null);

  const extension = await call(manualPath(user, 'extensions'), admin.token, manualInput, randomUUID());
  assert.equal(extension.status, 201);
  const renewed = await f.session(user.user_id);
  const purchased = await purchaseOrder(f, renewed, await f.plan());
  const attempt = await dispatched(f, renewed, purchased);
  assert.equal(await verifyEvidence(f, renewed, attempt, verifiedProof(attempt)), 'delivered');
  const periods = await readPeriods(f, user);
  assert.deepEqual(periods.map(period => period.origin), ['manual', 'manual', 'purchased']);
  assert.equal(periods[2].starts_at.getTime(), periods[1].ends_at.getTime());
});

test('manual subscription rechecks a waiting admin session and rolls back a period if its audit fails', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const call = await f.start();
  let waiting;
  await f.db.$transaction(async tx => {
    const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
    await tx.$queryRaw`SELECT id FROM "UserAccount" WHERE id = ${user.user_id}::uuid FOR UPDATE`;
    waiting = call(manualPath(user), admin.token, manualInput, randomUUID());
    waiting.catch(() => {});
    const deadline = performance.now() + 2500;
    while (true) {
      const [blocked] = await f.db.$queryRaw`
        SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))
      `;
      if (blocked) break;
      if (performance.now() >= deadline) assert.fail('Expected the manual subscription request to wait for the account lock');
      await pause(10);
    }
    assert.equal((await call('/admin/auth/logout', admin.token)).status, 204);
  });
  assert.equal((await waiting).status, 401);

  const replacement = await f.session(admin.admin_id, 'admin');
  const key = randomUUID();
  await f.db.$executeRaw`
    ALTER TABLE "ManualSubscriptionAction" ADD CONSTRAINT "manual_subscription_audit_test_failure"
    CHECK (reason <> 'integration audit rollback') NOT VALID
  `;
  try {
    assert.equal((await call(manualPath(user), replacement.token, { ...manualInput, reason: 'integration audit rollback' }, key)).status, 500);
    assert.equal((await readPeriods(f, user)).length, 0);
    assert.equal(await f.db.manualSubscriptionAction.count({ where: { request_key: key } }), 0);
  } finally {
    await f.db.$executeRaw`ALTER TABLE "ManualSubscriptionAction" DROP CONSTRAINT "manual_subscription_audit_test_failure"`;
  }
  assert.equal((await call(manualPath(user), replacement.token, manualInput, key)).status, 201);
  assert.equal((await readPeriods(f, user)).length, 1);
  assert.equal(await f.db.manualSubscriptionAction.count({ where: { request_key: key } }), 1);
});

test('subscription period history is private and reflects purchased queue, refund and unblock transitions', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const outsider = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const attempts = await Promise.all(Array.from({ length: 4 }, async () =>
    dispatched(f, user, await purchaseOrder(f, user, planId))));
  const [endedAttempt, activeAttempt, revokedAttempt, queuedAttempt] = attempts;
  const deliver = async (owner, attempt) => {
    assert.equal(await verifyEvidence(f, owner, attempt, verifiedProof(attempt)), 'delivered');
    return f.db.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: attempt.order_id } });
  };
  const ended = await deliver(user, endedAttempt);
  await f.db.subscriptionPeriod.update({ where: { id: ended.id }, data: {
    starts_at: new Date('2025-01-01T00:00:00Z'), ends_at: new Date('2025-04-01T00:00:00Z'),
  } });
  const active = await deliver(user, activeAttempt);
  const revoked = await deliver(user, revokedAttempt);
  const refundedReceipt = await f.db.paymentReceipt.findUniqueOrThrow({ where: { id: revoked.funding_receipt_id } });
  await synchronizeReceiptRefunds(f.db, refundedReceipt.id, refundVerifier(refundedReceipt, [externalRefund(refundedReceipt)]));
  const queued = await deliver(user, queuedAttempt);
  const manual = await appendManualPeriod(f.db, user.user_id, { value: 1, unit: 'month' });
  assert.equal(manual.status, 'appended');
  const foreign = await deliver(outsider, await dispatched(f, outsider, await purchaseOrder(f, outsider, planId)));

  const call = await f.start();
  const path = '/me/subscription-periods';
  const get = (query = '', token = user.token) => call(path + query, token, undefined, undefined, 'GET');
  const first = await get('?limit=2');
  assert.equal(first.status, 200);
  assert.equal(first.cacheControl, 'no-store');
  assert.equal(first.body.nextCursor, active.id);
  const second = await get('?limit=2&after=' + first.body.nextCursor);
  assert.equal(second.status, 200);
  assert.equal(second.body.nextCursor, null);
  const items = [...first.body.items, ...second.body.items];
  assert.deepEqual(items.map(item => [item.id, item.status]), [
    [queued.id, 'queued'], [active.id, 'active'], [ended.id, 'expired'],
  ]);
  for (const item of items) assert.deepEqual(Object.keys(item), ['id', 'status', 'startsAt', 'endsAt']);
  assert.equal(items[0].startsAt, items[1].endsAt);
  assert.equal(items[2].endsAt, '2025-04-01T00:00:00.000000Z');
  assert.deepEqual((await get('', outsider.token)).body.items.map(item => item.id), [foreign.id]);
  for (const query of ['?limit=0', '?limit=101', '?after=invalid', '?userId=' + outsider.user_id,
    ...[foreign.id, manual.id, revoked.id].map(id => '?after=' + id)]) {
    assert.equal((await get(query)).status, 400);
  }
  for (const token of ['', admin.token]) assert.equal((await get('', token)).status, 401);

  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  assert.equal((await get()).status, 401);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  const renewed = await f.session(user.user_id);
  const resumed = await get('', renewed.token);
  assert.equal(resumed.status, 200);
  assert.deepEqual(resumed.body.items.map(item => item.id), [queued.id, active.id, ended.id]);
  assert.equal(resumed.body.items[0].startsAt, resumed.body.items[1].endsAt);
  assert.notEqual(resumed.body.items[1].startsAt, items[1].startsAt);
  assert.ok((await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { id: revoked.id } })).revoked_at);
});

test('user order history is private, paginated and limited to visible statuses and approved fields', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const outsider = await f.user();
  const admin = await f.admin();
  const planId = await f.plan({ name: 'عنوان هنگام خرید' });
  const [completed, refunded, held, cancelled, expired, pending] = await Promise.all(
    Array.from({ length: 6 }, () => purchaseOrder(f, user, planId)),
  );
  const foreign = await purchaseOrder(f, outsider, planId);
  const [refundedAttempt, completedAttempt, heldAttempt] = await Promise.all(
    [refunded, completed, held].map(order => dispatched(f, user, order)),
  );
  assert.equal(await verifyEvidence(f, user, refundedAttempt, verifiedProof(refundedAttempt)), 'delivered');
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: refunded.id } });
  await synchronizeReceiptRefunds(f.db, receipt.id, refundVerifier(receipt, [externalRefund(receipt)]));
  assert.equal(await verifyEvidence(f, user, completedAttempt, verifiedProof(completedAttempt)), 'delivered');
  assert.equal(await verifyEvidence(f, user, heldAttempt, verifiedProof(heldAttempt, { amount: 1n })), 'support_review');
  await f.db.subscriptionOrder.updateMany({ where: { id: { in: [cancelled.id, foreign.id] } }, data: { status: 'cancelled' } });
  await f.db.subscriptionOrder.update({ where: { id: expired.id }, data: { status: 'expired' } });
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { name: 'عنوان تازه', price_toman: 9n } });

  const call = await f.start();
  const get = (path, token = user.token) => call(path, token, undefined, undefined, 'GET');
  const path = order => ordersPath + '/' + order.id;
  const first = await get(ordersPath + '?limit=2');
  assert.equal(first.status, 200);
  assert.equal(first.cacheControl, 'no-store');
  assert.equal(first.body.items.length, 2);
  const second = await get(ordersPath + '?limit=2&after=' + first.body.nextCursor);
  assert.equal(second.status, 200);
  assert.equal(second.body.nextCursor, null);
  const items = [...first.body.items, ...second.body.items];
  const expected = [completed, refunded, held, cancelled].sort((a, b) =>
    b.created_at - a.created_at || b.id.localeCompare(a.id));
  assert.deepEqual(items.map(item => item.id), expected.map(order => order.id));
  assert.deepEqual(items.map(item => item.status).sort(), ['cancelled', 'completed', 'paid_pending_activation', 'refunded']);
  for (const item of items) {
    assert.deepEqual(Object.keys(item), ['id', 'planName', 'term', 'paidAmountToman', 'createdAt', 'status']);
    assert.equal(item.planName, 'عنوان هنگام خرید');
    assert.equal(item.term, 'three_months');
  }
  for (const [order, amount] of [[completed, maxPrice.toString()], [refunded, maxPrice.toString()], [held, '1'], [cancelled, null]]) {
    const item = items.find(item => item.id === order.id);
    assert.equal(item.paidAmountToman, amount);
    const detail = await get(path(order));
    assert.equal(detail.status, 200);
    assert.equal(detail.cacheControl, 'no-store');
    assert.deepEqual(detail.body, item);
  }
  assert.equal(await verifyEvidence(f, user, heldAttempt, verifiedProof(heldAttempt, {
    amount: 2n, receiptReference: 'another-' + heldAttempt.id,
  })), 'support_review');
  const ambiguous = { ...items.find(item => item.id === held.id), paidAmountToman: null };
  assert.deepEqual((await get(path(held))).body, ambiguous);
  assert.deepEqual((await get(ordersPath)).body.items.find(item => item.id === held.id), ambiguous);
  const unknown = await get(path({ id: randomUUID() }));
  assert.equal(unknown.status, 404);
  for (const order of [expired, pending, foreign]) assert.deepEqual(await get(path(order)), unknown);
  assert.deepEqual(await get(path(completed), outsider.token), unknown);
  assert.equal((await get(ordersPath + '?after=' + foreign.id)).status, 400);
  assert.equal((await get(ordersPath + '?after=' + expired.id)).status, 400);
  assert.equal((await get(ordersPath + '?limit=101')).status, 400);
  assert.equal((await get(ordersPath + '?userId=' + outsider.user_id)).status, 400);
  assert.equal((await get(ordersPath + '/invalid')).status, 400);
  const expiredSession = await f.session(user.user_id, 'user', { expires_at: new Date(Date.now() - 1000) });
  for (const token of ['', admin.token, expiredSession.token]) {
    assert.equal((await get(ordersPath, token)).status, 401);
    assert.equal((await get(path(completed), token)).status, 401);
  }
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  assert.equal((await get(ordersPath)).status, 401);
  assert.equal((await get(path(completed))).status, 401);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  assert.equal((await get(path(completed), (await f.session(user.user_id)).token)).status, 200);
});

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
    const saved = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: firstId } });
    assert.equal(saved.status, 'unknown');
    assert.ok(saved.dispatch_claimed_at);
    assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: first.id } })).status, 'expired');
    assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: first.id } }), 0);
    assert.equal(await f.db.paymentReceipt.count({ where: { order_id: first.id } }), 0);
    const fresh = await call(ordersPath, user.token, { planId }, randomUUID());
    assert.equal(fresh.status, 201);
    assert.notEqual(fresh.body.id, first.id);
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

test('malformed gateway references cannot keep an order payable or expose a checkout URL', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const call = await f.start({ ...mockGateway(), async createSession() {
    return { kind: 'created', reference: ' padded-provider-reference ' };
  } });
  const response = await call(paymentsPath(order.id), user.token, undefined, randomUUID());
  assert.equal(response.status, 201);
  assert.equal(response.body.checkoutUrl, null);
  assert.equal(response.body.status, 'unknown');
  const stored = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: response.body.id } });
  assert.equal(stored.gateway_ref, null);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'expired');
});

test('a duplicate gateway session reference expires only the new order and keeps both attempts', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const other = await f.user();
  const planId = await f.plan();
  const first = await purchaseOrder(f, user, planId);
  const second = await purchaseOrder(f, other, planId);
  const reference = randomUUID();
  let dispatches = 0;
  const call = await f.start({ ...mockGateway(), async createSession() {
    dispatches++;
    return { kind: 'created', reference };
  } });
  const key = randomUUID();
  const [left, right] = await Promise.all([
    call(paymentsPath(first.id), user.token, undefined, key),
    call(paymentsPath(second.id), other.token, undefined, key),
  ]);
  assert.equal(left.status, 201);
  assert.equal(right.status, 201);
  const rejected = left.body.status === 'unknown' ? left : right;
  const accepted = rejected === left ? right : left;
  assert.equal(accepted.body.status, 'in_progress');
  assert.equal(rejected.body.status, 'unknown');
  assert.equal(rejected.body.checkoutUrl, null);
  const attempts = await f.db.paymentAttempt.findMany({ where: { id: { in: [left.body.id, right.body.id] } } });
  assert.equal(attempts.length, 2);
  assert.equal(attempts.find(attempt => attempt.id === accepted.body.id).gateway_ref, reference);
  assert.equal(attempts.find(attempt => attempt.id === rejected.body.id).gateway_ref, null);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: rejected.body.orderId } })).status, 'expired');
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: accepted.body.orderId } })).status, 'pending');
  const token = rejected === left ? user.token : other.token;
  assert.equal((await call(paymentsPath(rejected.body.orderId), token, undefined, key)).body.id, rejected.body.id);
  assert.equal(dispatches, 2);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: rejected.body.orderId } }), 0);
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
  let transactions = 0;
  const db = { $transaction(operation, options) {
    if (++transactions === 2) throw crash;
    return f.db.$transaction(operation, options);
  } };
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

  // The reconciliation delay elapses before independent positive evidence is first observed.
  await paymentDue(f, row);
  const proof = verifiedProof(row, { sessionReference: row.id });
  const results = await Promise.all([verifyEvidence(f, user, row, proof), verifyEvidence(f, user, row, proof)]);
  assert.deepEqual(results, ['support_review', 'support_review']);
  const [receipt] = await f.db.paymentReceipt.findMany({ where: { attempt_id: row.id } });
  assert.equal(receipt.hold_reason, 'order_expired');
  assert.equal(receipt.receipt_ref, proof.receiptReference);
  assert.equal(await f.db.paymentReceipt.count({ where: { attempt_id: row.id } }), 1);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'paid_pending_activation');
  const reconciledAttempt = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(reconciledAttempt.status, 'confirmed');
  assert.equal(reconciledAttempt.verified_amount, proof.amount);
  assert.equal((await call(paymentsPath(order.id), user.token, undefined, randomUUID())).status, 409);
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

const verificationPath = (orderId, attemptId) => paymentsPath(orderId) + '/' + attemptId + '/verify';

async function dispatched(f, user, order, adapter = mockGateway()) {
  const { attempt } = await startSubscriptionPayment(f.db, user, { orderId: order.id, key: randomUUID() }, adapter);
  return attempt;
}

function verifiedProof(attempt, overrides = {}) {
  return {
    kind: 'paid', provider: attempt.provider, merchantScope: attempt.merchant_scope,
    attemptId: attempt.id, orderId: attempt.order_id, sessionReference: attempt.gateway_ref,
    receiptReference: 'ref-' + attempt.id, amount: maxPrice, unit: 'toman', paidAt: new Date('2026-01-01T10:00:00Z'),
    ...overrides,
  };
}

function verifyEvidence(f, user, attempt, proof) {
  return verifySubscriptionPayment(f.db,
    { userId: user.user_id, orderId: attempt.order_id, attemptId: attempt.id },
    { ...mockGateway(), async verifyPayment() { return proof; } });
}

test('verification HTTP trusts only independent sandbox evidence and delivers exactly once under concurrent replay', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const outsider = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const sandbox = mockPaymentSandbox({ NODE_ENV: 'test', SUBSCRIPTION_PAYMENT_GATEWAY: 'mock' });
  const call = await f.start(sandbox.gateway);
  const created = await call(paymentsPath(order.id), user.token, undefined, randomUUID());
  assert.equal(created.status, 201);
  const path = verificationPath(order.id, created.body.id);

  assert.equal((await call(path, undefined)).status, 401);
  assert.equal((await call(path, outsider.token)).status, 404);
  assert.equal((await call(path, user.token, { verified: true, amount: maxPrice.toString() })).status, 400);
  assert.equal((await call(path + '?verified=true', user.token)).status, 400);
  assert.equal((await call(path, user.token, undefined, undefined, 'GET')).status, 404);
  const pending = await call(path, user.token);
  assert.deepEqual(pending.body, { attemptId: created.body.id, status: 'unverified' });
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);

  await sandbox.settle(created.body.id, 'paid');
  const results = await Promise.all(Array.from({ length: 4 }, () => call(path, user.token)));
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal(result.cacheControl, 'no-store');
    assert.deepEqual(result.body, { attemptId: created.body.id, status: 'delivered' });
  }
  const [receipt] = await f.db.paymentReceipt.findMany({ where: { order_id: order.id } });
  assert.ok(receipt);
  assert.equal(receipt.amount, maxPrice);
  assert.equal(receipt.delivery_state, 'delivered');
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 1);
  const period = await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: order.id } });
  const settled = await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(period.funding_receipt_id, receipt.id);
  assert.equal(period.funding_attempt_id, created.body.id);
  assert.equal(settled.selected_receipt_id, receipt.id);
  assert.equal(settled.status, 'completed');
});

test('verification rejects invalid identity, references, outcomes and unsupported units without granting a period', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const attempt = await dispatched(f, user, order);
  for (const bad of [
    { provider: 'unrelated' }, { merchantScope: 'unrelated' }, { attemptId: randomUUID() },
    { orderId: randomUUID() }, { sessionReference: 'wrong' }, { receiptReference: ' ' },
    { kind: 'unrecognized' }, { amount: 0n }, { amount: Number(maxPrice) }, { unit: 'rial' },
  ]) {
    await assert.rejects(verifyEvidence(f, user, attempt, verifiedProof(attempt, bad)), { status: 409 });
  }
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status, 'in_progress');
  assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt, { amount: maxPrice - 1n })), 'support_review');
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
  assert.equal(receipt.hold_reason, 'payment_mismatch');
  assert.equal(receipt.amount, maxPrice - 1n);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
});

test('global receipt conflicts and same-owner financial inconsistencies preserve original evidence', async t => {
  const f = await fixture(t);
  const userA = await f.user();
  const userB = await f.user();
  const planId = await f.plan();
  const orderA = await purchaseOrder(f, userA, planId);
  const orderB = await purchaseOrder(f, userB, planId);
  const [a, b] = await Promise.all([dispatched(f, userA, orderA), dispatched(f, userB, orderB)]);
  const sharedReference = 'conflict-' + randomUUID();
  const first = verifiedProof(a, { receiptReference: sharedReference });
  const second = verifiedProof(b, { receiptReference: sharedReference });
  const [statusA, statusB] = await Promise.all([verifyEvidence(f, userA, a, first), verifyEvidence(f, userB, b, second)]);
  assert.deepEqual([statusA, statusB].sort(), ['delivered', 'support_review']);
  const winner = statusA === 'delivered' ? { user: userA, attempt: a, proof: first } : { user: userB, attempt: b, proof: second };
  const loser = statusA === 'delivered' ? { user: userB, attempt: b, proof: second } : { user: userA, attempt: a, proof: first };
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { receipt_ref: sharedReference } });
  assert.equal(receipt.attempt_id, winner.attempt.id);
  assert.equal(await verifyEvidence(f, loser.user, loser.attempt, loser.proof), 'support_review');
  const observed = await f.db.paymentReceiptConflict.findMany({ where: { existing_receipt_id: receipt.id } });
  assert.equal(observed.length, 1);
  assert.equal(observed[0].observed_attempt_id, loser.attempt.id);
  assert.equal(observed[0].observed_amount, maxPrice);
  assert.equal(await verifyEvidence(f, winner.user, winner.attempt, { ...winner.proof, amount: 1n }), 'support_review');
  assert.equal(await f.db.paymentReceiptConflict.count({ where: { existing_receipt_id: receipt.id } }), 2);
  assert.deepEqual(await f.db.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } }), receipt);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: loser.attempt.order_id } }), 0);
});

test('expired start window preserves valid late payment and the Gregorian month-end schedule follows the existing timeline', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const attempt = await dispatched(f, user, order);
  const start = new Date(Date.now() - 3_600_000);
  await f.db.subscriptionOrder.update({ where: { id: order.id }, data: {
    created_at: start, payment_start_deadline: new Date(start.getTime() + 900_000),
  } });
  await f.db.paymentAttempt.update({ where: { id: attempt.id }, data: {
    started_at: new Date(start.getTime() + 1000), dispatch_claimed_at: new Date(start.getTime() + 1000),
  } });
  await f.db.$executeRaw`
    INSERT INTO "SubscriptionPeriod" (id, user_id, origin, starts_at, ends_at, duration_value, duration_unit, queue_position)
    VALUES (${randomUUID()}::uuid, ${user.user_id}::uuid, 'manual',
      '2099-01-01T00:00:00Z'::timestamptz, '2099-01-31T12:00:00.123456Z'::timestamptz, 1, 'month', 1)
  `;
  assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'delivered');
  const [interval] = await f.db.$queryRaw`
    SELECT to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS start,
      to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS end, queue_position
    FROM "SubscriptionPeriod" WHERE order_id = ${order.id}::uuid
  `;
  assert.deepEqual(interval, { start: '2099-01-31 12:00:00.123456', end: '2099-04-30 12:00:00.123456', queue_position: 2n });
});

test('block-only holds can be reconsidered after unblock while plan review stays permanent', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planA = await f.plan();
  const planB = await f.plan();
  const orderA = await purchaseOrder(f, user, planA);
  const orderB = await purchaseOrder(f, user, planB);
  const a = await dispatched(f, user, orderA);
  const b = await dispatched(f, user, orderB);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  assert.equal(await verifyEvidence(f, user, a, verifiedProof(a)), 'waiting_for_unblock');
  assert.equal(await verifyEvidence(f, user, b, verifiedProof(b)), 'waiting_for_unblock');
  assert.equal(await f.db.subscriptionPeriod.count({ where: { user_id: user.user_id } }), 0);
  for (const is_active of [false, true]) {
    await f.db.subscriptionPlan.update({ where: { id: planB }, data: { is_active } });
  }
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  assert.equal(await verifyEvidence(f, user, b, verifiedProof(b)), 'support_review');
  assert.equal((await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: orderB.id } })).hold_reason, 'plan_deactivated');
  assert.equal(await verifyEvidence(f, user, a, { kind: 'pending' }), 'delivered');
  assert.equal((await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: orderA.id } })).delivery_state, 'delivered');
});

test('concurrent receipts compete for one future slot and excess receipts never add a period', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const planId = await f.plan();
  const first = await purchaseOrder(f, user, planId);
  const second = await purchaseOrder(f, user, planId);
  const [a, b] = await Promise.all([dispatched(f, user, first), dispatched(f, user, second)]);
  await f.db.subscriptionPeriod.create({ data: {
    id: randomUUID(), origin: 'manual', user_id: user.user_id, starts_at: new Date('2099-01-01Z'),
    ends_at: new Date('2099-02-01Z'), queue_position: 1n, duration_value: 1, duration_unit: 'month',
  } });
  const [ra, rb] = await Promise.all([verifyEvidence(f, user, a, verifiedProof(a)), verifyEvidence(f, user, b, verifiedProof(b))]);
  assert.deepEqual([ra, rb].sort(), ['delivered', 'support_review']);
  const held = ra === 'support_review' ? a : b;
  const winner = ra === 'delivered' ? a : b;
  assert.equal((await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: held.order_id } })).hold_reason, 'queue_full');
  assert.equal(await verifyEvidence(f, user, winner, verifiedProof(winner, { receiptReference: randomUUID() })), 'support_review');
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: winner.order_id } }), 2);
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: winner.order_id, hold_reason: 'additional_receipt' } }), 1);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: winner.order_id } }), 1);
  await f.db.subscriptionPeriod.update({ where: { order_id: winner.order_id }, data: { first_started_at: new Date() } });
  assert.equal(await verifyEvidence(f, user, held, verifiedProof(held)), 'support_review');
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: held.order_id } }), 0);
});

test('receipt or period insertion failure rolls back the financial status and selected funding', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const attempt = await dispatched(f, user, order);
  const proof = verifiedProof(attempt);
  const target = { userId: user.user_id, orderId: order.id, attemptId: attempt.id };
  const adapter = { ...mockGateway(), async verifyPayment() { return proof; } };
  for (const failure of ['receipt', 'period']) {
    const db = {
      paymentAttempt: f.db.paymentAttempt,
      $transaction(run, options) {
        return f.db.$transaction(tx => run(new Proxy(tx, {
          get(delegate, field, receiver) {
            if (failure === 'period' && field === '$executeRaw') {
              return (sql, ...args) => sql.join('').includes('INSERT INTO "SubscriptionPeriod"')
                ? delegate.$executeRaw`SELECT 1 / 0` : delegate.$executeRaw(sql, ...args);
            }
            if (failure === 'receipt' && field === 'paymentReceipt') {
              return new Proxy(delegate.paymentReceipt, {
                get(receipts, method, inner) {
                  if (method === 'createMany') return input => receipts.createMany({
                    ...input, data: { ...input.data, attempt_id: randomUUID() },
                  });
                  return Reflect.get(receipts, method, inner);
                },
              });
            }
            return Reflect.get(delegate, field, receiver);
          },
        })), options);
      },
    };
    await assert.rejects(verifySubscriptionPayment(db, target, adapter), {
      code: failure === 'receipt' ? 'P2003' : 'P2010',
    });
    const saved = await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(saved.status, 'pending');
    assert.equal(saved.selected_receipt_id, null);
    assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status, 'in_progress');
    assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);
    assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
  }
  assert.equal(await verifySubscriptionPayment(f.db, target, adapter), 'delivered');
});

test('verification retains evidence when the account is blocked while the gateway query is in flight', async t => {
  const f = await fixture(t);
  const admin = await f.admin();
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const attempt = await dispatched(f, user, order);
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const adapter = { ...mockGateway(), verifyPayment() {
    started.resolve();
    return response.promise;
  } };
  const call = await f.start(adapter);
  const verification = call(verificationPath(order.id, attempt.id), user.token);
  try {
    await Promise.race([started.promise, verification.then(outcome => {
      throw new Error('Verification did not query the gateway: ' + outcome.status);
    })]);
    assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
    response.resolve(verifiedProof(attempt));
    assert.equal((await verification).status, 401);
    const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { attempt_id: attempt.id } });
    assert.equal(receipt.delivery_state, 'waiting_for_unblock');
    assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
    assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
    const fresh = await f.session(user.user_id);
    assert.equal((await call(verificationPath(order.id, attempt.id), fresh.token)).body.status, 'delivered');
  } finally {
    response.resolve(verifiedProof(attempt));
    await verification;
  }
});

test('verified expiration retains later payment for review without reopening the order', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const attempt = await dispatched(f, user, order);
  assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt, { kind: 'expired' })), 'expired');
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'expired');
  assert.equal(await f.db.financialSms.count({ where: { receipt: { order_id: order.id } } }), 0);
  assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'support_review');
  assert.equal((await f.db.paymentReceipt.findFirstOrThrow({ where: { attempt_id: attempt.id } })).hold_reason, 'order_expired');
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
  await assert.rejects(startSubscriptionPayment(f.db, user, { orderId: order.id, key: randomUUID() }, mockGateway()), { status: 409 });
});

const sandboxEnv = { NODE_ENV: 'test', SUBSCRIPTION_PAYMENT_GATEWAY: 'mock' };

async function paymentDue(f, attempt, extra = {}) {
  const claimed = new Date(Date.now() - 61_000);
  await f.db.paymentAttempt.update({ where: { id: attempt.id }, data: {
    dispatch_claimed_at: claimed, reconcile_after: null, ...extra,
  } });
}

test('payment reconciliation shares durable mock evidence across worker restarts and reclaims expired leases', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const sandbox = mockPaymentSandbox(sandboxEnv, durableMockStore(() => f.db));
  const attempt = await dispatched(f, user, order, sandbox.gateway);
  assert.equal(await claimPaymentVerification(f.db, sandbox.gateway), undefined);
  await sandbox.settle(attempt.id, 'paid');
  await paymentDue(f, attempt);

  // This worker committed a lease and obtained a result, then stopped before persisting it.
  await assert.rejects(f.db.$executeRaw`
    UPDATE "PaymentAttempt" SET reconcile_lease_token = ${randomUUID()}::uuid WHERE id = ${attempt.id}::uuid
  `, error => error.meta?.driverAdapterError?.cause?.originalCode === '23514' &&
    error.meta?.driverAdapterError?.cause?.originalMessage?.includes('PaymentAttempt_reconcile_lease_pair_check'));
  const claims = await Promise.all(Array.from({ length: 4 }, () => claimPaymentVerification(f.db, sandbox.gateway)));
  assert.equal(claims.filter(Boolean).length, 1);
  const first = claims.find(Boolean);
  assert.equal(first.attemptId, attempt.id);
  const proof = await sandbox.gateway.verifyPayment({
    attemptId: attempt.id, orderId: order.id, sessionReference: attempt.gateway_ref, signal: new AbortController().signal,
  });
  assert.equal(proof.kind, 'paid');
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);
  assert.equal(await reconcileNextPayment(f.db, sandbox.gateway), false);
  await paymentDue(f, attempt, { reconcile_lease_until: new Date(Date.now() - 1000) });

  const restarted = paymentGatewayFromEnvironment(sandboxEnv, () => f.db);
  assert.equal(await reconcileNextPayment(f.db, restarted), true);
  assert.equal(await reconcileNextPayment(f.db, restarted), false);
  const stored = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
  assert.equal(stored.receipt_ref, proof.receiptReference);
  assert.equal(stored.delivery_state, 'delivered');
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 1);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 1);
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).reconcile_lease_token, null);
});

test('reconciliation records only definitive failures and preserves unknown outcomes, errors and timeouts', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const planId = await f.plan();
  const sandbox = mockPaymentSandbox(sandboxEnv, durableMockStore(() => f.db));
  for (const outcome of ['failed', 'cancelled', 'expired', 'pending', 'error', 'timeout']) {
    const order = await purchaseOrder(f, user, planId);
    const attempt = await dispatched(f, user, order, sandbox.gateway);
    const unavailable = ['error', 'timeout'].includes(outcome);
    const retry = unavailable || outcome === 'pending';
    if (!retry) await sandbox.settle(attempt.id, outcome);
    await paymentDue(f, attempt);
    const gateway = { ...sandbox.gateway, verifyPayment(input) {
      if (outcome === 'error') throw new Error('Private transient error');
      if (outcome === 'timeout') return new Promise(resolve => input.signal.addEventListener('abort', () =>
        resolve({ kind: 'failed' }), { once: true }));
      return sandbox.gateway.verifyPayment(input);
    }, createSession() { throw new Error('Worker must never create a session'); } };
    assert.equal(await reconcileNextPayment(f.db, gateway), true);
    const updated = await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    assert.equal(updated.status, unavailable ? 'unknown' : outcome === 'pending' ? 'in_progress' : outcome);
    assert.equal(updated.reconcile_lease_token, null);
    assert.equal(updated.reconcile_lease_until, null);
    assert.equal(Boolean(updated.reconcile_after), retry);
    assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } })).status,
      ['failed', 'pending'].includes(outcome) ? 'pending' : 'expired');
    assert.equal(await reconcileNextPayment(f.db, gateway), false);
    assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);
  }
});

test('payment lease expiration fences stale negative results and all gateway calls run outside the delivery transaction', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const sandbox = mockPaymentSandbox(sandboxEnv, durableMockStore(() => f.db));
  const attempt = await dispatched(f, user, order, sandbox.gateway);
  await paymentDue(f, attempt);
  const old = await claimPaymentVerification(f.db, sandbox.gateway);
  await paymentDue(f, attempt, { reconcile_lease_until: new Date(Date.now() - 1000) });
  const current = await claimPaymentVerification(f.db, sandbox.gateway);
  assert.notEqual(old.token, current.token);
  await sandbox.settle(attempt.id, 'paid');
  let inTransaction = false;
  const outside = {
    paymentAttempt: f.db.paymentAttempt,
    $transaction: (run, options) => f.db.$transaction(async tx => {
      inTransaction = true;
      try { return await run(tx); }
      finally { inTransaction = false; }
    }, options),
  };
  const info = { userId: user.user_id, orderId: order.id, attemptId: attempt.id };
  const stale = await verifySubscriptionPayment(outside, info, { ...sandbox.gateway, async verifyPayment() {
    assert.equal(inTransaction, false);
    return verifiedProof(attempt, { kind: 'cancelled' });
  } }, old.token);
  assert.equal(stale, 'unverified');
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status, 'in_progress');
  assert.equal(await verifySubscriptionPayment(outside, info, { ...sandbox.gateway, async verifyPayment(input) {
    assert.equal(inTransaction, false);
    const [locked] = await f.db.$queryRaw`SELECT id FROM "PaymentAttempt" WHERE id = ${attempt.id}::uuid FOR UPDATE NOWAIT`;
    assert.equal(locked.id, attempt.id);
    return sandbox.gateway.verifyPayment(input);
  } }, old.token), 'delivered');
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 1);
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).reconcile_lease_token, current.token);
  assert.equal(await claimPaymentVerification(f.db, sandbox.gateway), undefined);
});

test('a worker interruption after the receipt write rolls back both receipt and period before safe recovery', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const sandbox = mockPaymentSandbox(sandboxEnv, durableMockStore(() => f.db));
  const attempt = await dispatched(f, user, order, sandbox.gateway);
  await sandbox.settle(attempt.id, 'paid');
  await paymentDue(f, attempt);
  let sawReceiptBeforeFailure = false;
  const interrupted = {
    $queryRaw: f.db.$queryRaw.bind(f.db), $executeRaw: f.db.$executeRaw.bind(f.db),
    subscriptionOrder: f.db.subscriptionOrder, paymentAttempt: f.db.paymentAttempt,
    $transaction(run, options) {
      return f.db.$transaction(tx => run(new Proxy(tx, {
        get(delegate, field, receiver) {
          if (field !== '$executeRaw') return Reflect.get(delegate, field, receiver);
          return async (sql, ...args) => {
            if (!sql.join('').includes('INSERT INTO "SubscriptionPeriod"')) return delegate.$executeRaw(sql, ...args);
            sawReceiptBeforeFailure = await delegate.paymentReceipt.count({ where: { order_id: order.id } }) === 1;
            throw new Error('Interrupted before the delivery transaction committed');
          };
        },
      })), options);
    },
  };
  assert.equal(await reconcileNextPayment(interrupted, sandbox.gateway), true);
  assert.equal(sawReceiptBeforeFailure, true);
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status, 'in_progress');
  await paymentDue(f, attempt);
  assert.equal(await reconcileNextPayment(f.db, paymentGatewayFromEnvironment(sandboxEnv, () => f.db)), true);
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 1);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 1);
});

test('blocked-delivery recovery only resumes eligible block-only receipts and never clears support holds', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const goodPlan = await f.plan();
  const disabledPlan = await f.plan();
  const order = await purchaseOrder(f, user, goodPlan);
  const deactivated = await purchaseOrder(f, user, disabledPlan);
  const excess = await purchaseOrder(f, user, goodPlan);
  const a = await dispatched(f, user, order);
  const b = await dispatched(f, user, deactivated);
  const c = await dispatched(f, user, excess);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  for (const attempt of [a, b, c]) {
    assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'waiting_for_unblock');
  }
  await resumeEligiblePayments(f.db, undefined, true);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { user_id: user.user_id } }), 0);
  for (const is_active of [false, true]) {
    await f.db.subscriptionPlan.update({ where: { id: disabledPlan }, data: { is_active } });
  }
  // A future manual period means the first recovered purchase uses the only future slot.
  await f.db.subscriptionPeriod.create({ data: {
    id: randomUUID(), origin: 'manual', user_id: user.user_id, starts_at: new Date('2099-01-01Z'),
    ends_at: new Date('2099-02-01Z'), queue_position: 1n, duration_value: 1, duration_unit: 'month',
  } });
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  await resumeEligiblePayments(f.db);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { user_id: user.user_id, origin: 'purchased' } }), 0);
  await Promise.all([resumeEligiblePayments(f.db, undefined, true), resumeEligiblePayments(f.db, undefined, true)]);
  assert.equal((await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: deactivated.id } })).hold_reason, 'plan_deactivated');
  const periods = await f.db.subscriptionPeriod.findMany({ where: { user_id: user.user_id, origin: 'purchased' } });
  assert.equal(periods.length, 1);
  const held = periods[0].order_id === order.id ? excess.id : order.id;
  assert.equal((await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: held } })).hold_reason, 'queue_full');
  await f.db.subscriptionPeriod.update({ where: { id: periods[0].id }, data: { first_started_at: new Date() } });
  await resumeEligiblePayments(f.db, undefined, true);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { user_id: user.user_id, origin: 'purchased' } }), 1);
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: { in: [held, deactivated.id] }, delivery_state: 'support_review' } }), 2);
});

test('API startup leaves due payments untouched and parallel dedicated worker loops claim each payment once', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const sandbox = mockPaymentSandbox(sandboxEnv, durableMockStore(() => f.db));
  const attempt = await dispatched(f, user, order, sandbox.gateway);
  await sandbox.settle(attempt.id, 'paid');
  await paymentDue(f, attempt);
  const previous = Object.fromEntries(Object.keys(sandboxEnv).map(name => [name, process.env[name]]));
  let call;
  try {
    Object.assign(process.env, sandboxEnv);
    call = await f.start();
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  assert.equal((await call('/health', undefined, undefined, undefined, 'GET')).status, 200);
  await pause(1100);
  assert.equal(await f.db.paymentReceipt.count({ where: { order_id: order.id } }), 0);

  let dispatches = 0;
  const gateway = { ...sandbox.gateway, verifyPayment(input) {
    dispatches++;
    return sandbox.gateway.verifyPayment(input);
  } };
  const stop = new AbortController();
  const loops = [runPaymentWorker(f.db, gateway, stop.signal, 100), runPaymentWorker(f.db, gateway, stop.signal, 100)];
  try {
    for (let check = 0; check < 40; check++) {
      if (await f.db.subscriptionPeriod.count({ where: { order_id: order.id } })) break;
      await pause(50);
    }
    assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 1);
  } finally {
    stop.abort();
    await Promise.all(loops);
  }
  assert.equal(dispatches, 1);
});

const finance = '/admin/finance';

test('financial queries are private and paginate filtered orders with exact financial evidence', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const orders = await Promise.all([purchaseOrder(f, user, planId), purchaseOrder(f, user, planId)]);
  const first = await dispatched(f, user, orders[0]);
  const second = await dispatched(f, user, orders[1]);
  const evidence = verifiedProof(first, { amount: maxPrice - 1n });
  assert.equal(await verifyEvidence(f, user, first, evidence), 'support_review');
  assert.equal(await verifyEvidence(f, user, second, verifiedProof(second, { receiptReference: evidence.receiptReference })), 'support_review');
  const call = await f.start();
  const read = (path, token = admin.token) => call(finance + path, token, undefined, undefined, 'GET');
  assert.equal((await read('/orders', user.token)).status, 401);
  assert.equal((await read('/orders?limit=101')).status, 400);
  assert.equal((await read('/orders?from=2025-02-30T00:00:00Z')).status, 400);
  const all = await read('/orders?planId=' + planId + '&limit=1');
  assert.equal(all.cacheControl, 'no-store');
  assert.equal(all.body.items.length, 1);
  const next = await read('/orders?planId=' + planId + '&limit=1&cursor=' + all.body.nextCursor);
  assert.equal(next.body.items.length, 1);
  assert.notEqual(next.body.items[0].id, all.body.items[0].id);
  const filtered = await read('/orders?paidUndelivered=true&holdReason=payment_mismatch&reference=' + evidence.receiptReference);
  assert.deepEqual(filtered.body.items.map(row => row.id), [orders[0].id]);
  assert.equal((await read('/orders?attemptId=' + second.id)).body.items[0].id, orders[1].id);
  const detail = await read('/orders/' + orders[0].id);
  assert.equal(detail.body.amount_snapshot, maxPrice.toString());
  assert.equal(detail.body.receipts.items[0].amount, (maxPrice - 1n).toString());
  assert.equal(detail.body.conflicts.items[0].observed_order_id, orders[1].id);
  assert.equal(detail.body.user.password_hash, undefined);
  const conflicts = await read('/receipt-conflicts?open=true&orderId=' + orders[1].id);
  assert.equal(conflicts.body.items.length, 1);
  assert.equal((await read('/receipt-conflicts/' + conflicts.body.items[0].id)).body.evidence_digest, undefined);
});

async function financeConflict(f, user, planId) {
  const original = await purchaseOrder(f, user, planId);
  const observed = await purchaseOrder(f, user, planId);
  const first = await dispatched(f, user, original);
  const second = await dispatched(f, user, observed);
  const proof = verifiedProof(first, { amount: maxPrice - 1n });
  await verifyEvidence(f, user, first, proof);
  await verifyEvidence(f, user, second, verifiedProof(second, { receiptReference: proof.receiptReference }));
  return f.db.paymentReceiptConflict.findFirstOrThrow({ where: { observed_order_id: observed.id } });
}

test('financial conflict decisions are typed, append-only, idempotent and allow external follow-up', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const other = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const call = await f.start();
  const ticketId = randomUUID();
  const externalTicket = randomUUID();
  await f.db.supportConversation.createMany({ data: [
    { id: ticketId, owner_user_id: user.user_id }, { id: externalTicket, owner_user_id: other.user_id },
  ] });
  for (const outcome of ['duplicate_evidence', 'belongs_to_another_order', 'financial_mismatch']) {
    const conflict = await financeConflict(f, user, planId);
    const path = finance + '/receipt-conflicts/' + conflict.id + '/resolutions';
    const request = (body, key = randomUUID(), token = admin.token) => call(path, token, body, key);
    assert.equal((await request({ outcome }, randomUUID(), user.token)).status, 401);
    assert.equal((await request({ outcome: 'close' })).status, 400);
    assert.equal((await request({ outcome, ticketId: externalTicket })).status, 409);
    const key = randomUUID();
    const follow = await request({ outcome: 'external_follow_up_required' }, key);
    assert.equal(follow.status, 200);
    assert.equal(follow.body.resolved, false);
    assert.deepEqual((await request({ outcome: 'external_follow_up_required' }, key)).body, follow.body);
    assert.equal((await request({ outcome }, key)).status, 409);
    assert.equal((await request({ outcome: 'external_follow_up_required' })).status, 409);
    const resolved = await request({ outcome, reason: 'Reviewed externally', ticketId });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.resolved, true);
    assert.equal((await request({ outcome: 'external_follow_up_required' })).status, 409);
    const history = await call(finance + '/orders/' + conflict.observed_order_id + '/actions', admin.token, undefined, undefined, 'GET');
    assert.equal(history.body.items.length, 5);
    const saved = history.body.items.find(item => item.id === resolved.body.actionId);
    assert.equal(saved.ticket_id, ticketId);
    assert.equal(saved.reason, 'Reviewed externally');
    assert.equal(await f.db.paymentReceipt.count({ where: { order_id: conflict.observed_order_id } }), 0);
    await assert.rejects(f.db.$executeRaw`DELETE FROM "FinancialAdminAction" WHERE id = ${saved.id}::uuid`);
    await assert.rejects(f.db.$executeRaw`UPDATE "FinancialAdminAction" SET reason = 'changed' WHERE id = ${saved.id}::uuid`);
  }
});

test('manual finance delivery revalidates holds, preserves declines and deduplicates activation SMS', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const attempt = await dispatched(f, user, order);
  const otherOrder = await purchaseOrder(f, user, planId);
  const call = await f.start();
  const approval = finance + '/orders/' + order.id + '/delivery-approvals';
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: false } });
  assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'support_review');
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
  const body = { receiptId: receipt.id };
  assert.equal((await call(approval, user.token, body, randomUUID())).status, 401);
  assert.equal((await call(approval, admin.token, body)).status, 400);
  assert.equal((await call(approval, admin.token, body, randomUUID())).status, 409);
  const declined = await call(finance + '/orders/' + order.id + '/delivery-declines', admin.token, body, randomUUID());
  assert.equal(declined.status, 200);
  assert.equal(declined.body.outcome, 'declined');
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: true } });
  await resumeEligiblePayments(f.db, undefined, true);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 0);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  assert.equal((await call(approval, admin.token, body, randomUUID())).status, 409);
  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  assert.equal((await call(finance + '/orders/' + otherOrder.id + '/delivery-approvals', admin.token, body, randomUUID())).status, 409);

  const key = randomUUID();
  const successes = await Promise.all([call(approval, admin.token, body, key), call(approval, admin.token, body, key)]);
  assert.deepEqual(successes.map(value => value.status), [200, 200]);
  assert.deepEqual(successes[0].body, successes[1].body);
  assert.equal(successes[0].body.previousHoldReason, 'plan_deactivated');
  assert.equal(successes[0].body.approvedAt, successes[0].body.startsAt);
  assert.equal((await call(approval, admin.token, { ...body, reason: 'changed' }, key)).status, 409);
  assert.equal((await call(approval, admin.token, body, randomUUID())).status, 409);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { order_id: order.id } }), 1);
  assert.equal(await f.db.financialAdminAction.count({ where: { order_id: order.id, operation: 'decline_delivery' } }), 1);
  const sms = await f.db.financialSms.findFirstOrThrow({ where: { receipt_id: receipt.id, event: 'manual_activation' } });
  const notices = new Set();
  let calls = 0;
  const sender = { async send(input) {
    if (input.idempotencyKey !== sms.id) throw new Error('Temporarily unavailable');
    notices.add(input.idempotencyKey);
    if (++calls === 1) throw new Error('Lost acknowledgment');
  } };
  for (let i = 0; i < 3; i++) {
    const { sent_at } = await f.db.financialSms.findUniqueOrThrow({ where: { id: sms.id } });
    if (sent_at) break;
    await f.db.financialSms.update({ where: { id: sms.id }, data: { next_attempt_at: new Date(0) } });
    await dispatchFinancialSms(f.db, sender);
  }
  assert.equal(calls, 2);
  assert.equal(notices.size, 1);
  assert.ok((await f.db.financialSms.findUniqueOrThrow({ where: { id: sms.id } })).sent_at);
});

test('financial SMS keep their original destination through blocking, duplicate enqueue and worker restart', async t => {
  const f = await fixture(t);
  const mobile = randomUUID();
  const user = await f.user({ mobile_key: mobile });
  const admin = await f.admin();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const attempt = await dispatched(f, user, order);
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: false } });
  assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'support_review');
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: true } });
  const call = await f.start();
  const approval = await call(finance + '/orders/' + order.id + '/delivery-approvals', admin.token,
    { receiptId: receipt.id }, randomUUID());
  assert.equal(approval.status, 200);
  const jobs = () => f.db.financialSms.findMany({ where: { receipt_id: receipt.id }, orderBy: { event: 'asc' } });
  const [payment, activation] = await jobs();
  assert.equal(payment.event, 'payment_confirmed');
  assert.equal(activation.event, 'manual_activation');
  assert.ok([payment, activation].every(job => job.destination_mobile === mobile));
  const checksum = job => [job.id, job.event, job.period_id, job.destination_mobile, job.message];

  const newMobile = randomUUID();
  await f.db.userAccount.update({ where: { id: user.user_id }, data: { mobile_key: newMobile, mobile_verified_at: new Date() } });
  await f.db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "UserAccount" WHERE id = ${user.user_id}::uuid FOR UPDATE`;
    await enqueueFinancialSms(tx, receipt.id, 'payment_confirmed', 'duplicate');
    await enqueueFinancialSms(tx, receipt.id, 'manual_activation', 'duplicate', activation.period_id);
  });
  assert.deepEqual((await jobs()).map(checksum), [payment, activation].map(checksum));
  await assert.rejects(f.db.$executeRaw`
    UPDATE "FinancialSms" SET destination_mobile = ${newMobile} WHERE id = ${activation.id}::uuid
  `, error => error.meta?.driverAdapterError?.cause?.originalCode === '23514');
  await assert.rejects(f.db.$executeRaw`
    INSERT INTO "FinancialSms" (id, receipt_id, event, message)
    VALUES (${randomUUID()}::uuid, ${receipt.id}::uuid, 'payment_confirmed', 'duplicate')
    ON CONFLICT DO NOTHING
  `, error => error.meta?.driverAdapterError?.cause?.originalCode === '23514');

  assert.equal(await setUserBlocked(f.db, admin, user.user_id, true), 'updated');
  const sends = [];
  const unacknowledged = { async send(input) {
    sends.push([input.idempotencyKey, input.mobile]);
    throw new Error('Lost acknowledgment');
  } };
  assert.equal(await dispatchFinancialSms(f.db, unacknowledged), true);
  assert.equal(await dispatchFinancialSms(f.db, unacknowledged), true);
  assert.equal(await dispatchFinancialSms(f.db, unacknowledged), false);
  assert.deepEqual(sends, []);
  for (const job of await jobs()) {
    assert.equal(job.skipped_at, null);
    assert.equal(job.sent_at, null);
    assert.equal(job.lease_token, null);
    assert.ok(job.next_attempt_at > new Date());
  }

  assert.equal(await setUserBlocked(f.db, admin, user.user_id, false), 'updated');
  const makeDue = id => f.db.financialSms.update({ where: { id }, data: { next_attempt_at: new Date(0) } });
  await makeDue(activation.id);
  assert.equal(await dispatchFinancialSms(f.db, unacknowledged), true);
  assert.equal((await jobs())[1].sent_at, null);
  await makeDue(activation.id);
  await makeDue(payment.id);
  const stop = new AbortController();
  const acknowledged = new Set();
  await runPaymentWorker(f.db, undefined, AbortSignal.any([stop.signal, AbortSignal.timeout(5_000)]), 100, {
    async send(input) {
      sends.push([input.idempotencyKey, input.mobile]);
      acknowledged.add(input.idempotencyKey);
      if (acknowledged.size === 2) stop.abort();
    },
  });
  assert.deepEqual(acknowledged, new Set([activation.id, payment.id]));
  assert.equal(sends.length, 3);
  assert.deepEqual(sends[0], [activation.id, mobile]);
  assert.deepEqual(sends.filter(([key]) => key === activation.id), [[activation.id, mobile], [activation.id, mobile]]);
  assert.ok(sends.every(([, destination]) => destination === mobile));
  const delivered = await jobs();
  assert.deepEqual(delivered.map(checksum), [payment, activation].map(checksum));
  assert.ok(delivered.every(job => job.sent_at && job.skipped_at === null));
});

test('manual finance delivery blocks mismatches and unresolved conflicts and admits only one future period', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const call = await f.start();
  const approve = (orderId, receiptId) => call(finance + '/orders/' + orderId + '/delivery-approvals',
    admin.token, { receiptId }, randomUUID());
  const mismatch = await financeConflict(f, user, planId);
  assert.equal((await approve(mismatch.observed_order_id, mismatch.existing_receipt_id)).status, 409);
  const orders = await Promise.all([purchaseOrder(f, user, planId), purchaseOrder(f, user, planId)]);
  const attempts = await Promise.all(orders.map(order => dispatched(f, user, order)));
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: false } });
  for (const attempt of attempts) await verifyEvidence(f, user, attempt, verifiedProof(attempt));
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: true } });
  const receipts = await f.db.paymentReceipt.findMany({ where: { order_id: { in: orders.map(order => order.id) } } });
  await verifyEvidence(f, user, attempts[1], verifiedProof(attempts[1], {
    receiptReference: receipts.find(row => row.order_id === orders[0].id).receipt_ref,
  }));
  const conflict = await f.db.paymentReceiptConflict.findFirstOrThrow({ where: { observed_order_id: orders[1].id } });
  assert.equal((await approve(orders[0].id, conflict.existing_receipt_id)).status, 409);
  assert.equal((await call(finance + '/receipt-conflicts/' + conflict.id + '/resolutions', admin.token,
    { outcome: 'belongs_to_another_order' }, randomUUID())).status, 200);
  const mismatchReceipt = await f.db.paymentReceipt.findUniqueOrThrow({ where: { id: mismatch.existing_receipt_id } });
  assert.equal((await approve(mismatchReceipt.order_id, mismatchReceipt.id)).status, 409);
  await f.db.subscriptionPeriod.create({ data: {
    id: randomUUID(), user_id: user.user_id, origin: 'manual', queue_position: 1n, duration_value: 1,
    duration_unit: 'month', starts_at: new Date('2099-01-01'), ends_at: new Date('2099-02-01'),
  } });
  const outcomes = await Promise.all(receipts.map(row => approve(row.order_id, row.id)));
  assert.deepEqual(outcomes.map(row => row.status).sort(), [200, 409]);
  assert.equal(await f.db.subscriptionPeriod.count({ where: { user_id: user.user_id, origin: 'purchased' } }), 1);
  assert.equal(await f.db.financialSms.count({ where: { receipt_id: { in: receipts.map(row => row.id) }, event: 'manual_activation' } }), 0);
});

function externalRefund(receipt, overrides = {}) {
  return { provider: receipt.provider, merchantScope: receipt.merchant_scope, receiptReference: receipt.receipt_ref,
    refundReference: randomUUID(), amount: receipt.amount, unit: receipt.unit, refundedAt: new Date(), ...overrides };
}

function refundVerifier(receipt, refunds) {
  return {
    provider: receipt.provider, merchantScope: receipt.merchant_scope,
    async verifyRefunds({ receiptReference }) {
      assert.equal(receiptReference, receipt.receipt_ref);
      return refunds ? { kind: 'confirmed', refunds } : { kind: 'unknown' };
    },
  };
}

test('refund synchronization keeps duplicate/conflicting evidence and revokes only the funded active period', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const other = await f.user();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const otherOrder = await purchaseOrder(f, other, planId);
  const [a, b] = await Promise.all([dispatched(f, user, order), dispatched(f, other, otherOrder)]);
  assert.equal(await verifyEvidence(f, user, a, verifiedProof(a)), 'delivered');
  assert.equal(await verifyEvidence(f, other, b, verifiedProof(b)), 'delivered');
  assert.equal(await verifyEvidence(f, user, a, verifiedProof(a, { receiptReference: randomUUID() })), 'support_review');
  const period = await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: order.id } });
  const main = await f.db.paymentReceipt.findUniqueOrThrow({ where: { id: period.funding_receipt_id } });
  const excess = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id, id: { not: main.id } } });
  const unrelated = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: otherOrder.id } });
  const active = who => hasActiveSubscription(f.db, who.user_id, BigInt(Date.now()) * 1000n);
  assert.equal(await active(user), true);
  const sync = (receipt, proofs) => synchronizeReceiptRefunds(f.db, receipt.id, refundVerifier(receipt, proofs));
  await sync(excess, null);
  assert.equal(await f.db.paymentRefund.count({ where: { receipt_id: excess.id } }), 0);
  await sync(excess, [externalRefund(excess, { amount: excess.amount - 1n })]);
  assert.equal(await f.db.paymentRefund.count({ where: { receipt_id: excess.id } }), 0);
  assert.equal(await f.db.paymentRefundEvidence.count({ where: { receipt_id: excess.id, reason: 'amount_or_unit_mismatch' } }), 1);
  const spare = externalRefund(excess);
  await sync(excess, [spare, spare]);
  assert.equal(await active(user), true);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'completed');

  const proof = externalRefund(main);
  const second = externalRefund(main);
  await Promise.all([sync(main, [proof, second, second]), sync(main, [proof])]);
  assert.equal(await f.db.paymentRefund.count({ where: { receipt_id: main.id } }), 1);
  assert.equal(await f.db.paymentRefundEvidence.count({ where: { receipt_id: main.id, reason: 'additional_refund' } }), 1);
  assert.equal(await active(user), false);
  assert.equal(await active(other), true);
  const saved = await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { id: period.id } });
  assert.ok(saved.revoked_at);
  assert.deepEqual(saved.starts_at, period.starts_at);
  assert.deepEqual(saved.ends_at, period.ends_at);
  assert.deepEqual(await f.db.paymentReceipt.findUniqueOrThrow({ where: { id: main.id } }), main);
  await sync(unrelated, [externalRefund(unrelated, { refundReference: second.refundReference })]);
  assert.equal(await active(other), true);
  assert.equal(await f.db.paymentRefundEvidence.count({ where: { receipt_id: unrelated.id, reason: 'reference_conflict' } }), 1);

  const call = await f.start();
  const read = path => call(finance + path, admin.token, undefined, undefined, 'GET');
  const detail = await read('/orders/' + order.id);
  assert.equal(detail.body.refunds.items.length, 2);
  assert.equal(detail.body.refundEvidence.items.length, 2);
  assert.equal(detail.body.refunds.items.some(row => 'evidence_digest' in row), false);
  assert.deepEqual((await read('/orders?refundStatus=confirmed&planId=' + planId)).body.items.map(row => row.id), [order.id]);
  assert.deepEqual((await read('/orders?reference=' + proof.refundReference)).body.items.map(row => row.id), [order.id]);
  assert.equal(await f.db.financialSms.count({ where: { receipt_id: main.id, event: 'payment_confirmed' } }), 1);
  assert.equal(await f.db.financialSms.count({ where: { receipt_id: main.id, event: 'manual_activation' } }), 0);
  const replacement = await purchaseOrder(f, user, planId);
  const c = await dispatched(f, user, replacement);
  assert.equal(await verifyEvidence(f, user, c, verifiedProof(c)), 'delivered');
  assert.equal(await active(user), true);
});

test('verified refunds exclude queued periods and never let a refunded paused period resume', async t => {
  const f = await fixture(t);
  const admin = await f.admin();
  const user = await f.user();
  const planId = await f.plan();
  const active = await purchaseOrder(f, user, planId);
  const future = await purchaseOrder(f, user, planId);
  for (const order of [active, future]) {
    const attempt = await dispatched(f, user, order);
    assert.equal(await verifyEvidence(f, user, attempt, verifiedProof(attempt)), 'delivered');
  }
  const period = await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: future.id } });
  assert.ok(period.starts_at > new Date());
  const receipt = await f.db.paymentReceipt.findUniqueOrThrow({ where: { id: period.funding_receipt_id } });
  await setUserBlocked(f.db, admin, user.user_id, true);
  const proof = externalRefund(receipt);
  await synchronizeReceiptRefunds(f.db, receipt.id, refundVerifier(receipt, [proof]));
  await setUserBlocked(f.db, admin, user.user_id, false);
  const saved = await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { id: period.id } });
  assert.ok(saved.revoked_at);
  assert.equal(saved.starts_at, null);
  assert.ok((await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: active.id } })).starts_at);
  assert.ok(await hasActiveSubscription(f.db, user.user_id, BigInt(Date.now()) * 1000n));
  const fresh = await f.session(user.user_id);
  const another = await purchaseOrder(f, fresh, planId);
  const replacement = await dispatched(f, fresh, another);
  assert.equal(await verifyEvidence(f, fresh, replacement, verifiedProof(replacement)), 'delivered');
  assert.ok((await f.db.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: another.id } })).starts_at > new Date());
});

test('simultaneous refund and manual delivery cannot leave the funded period usable', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const admin = await f.admin();
  const planId = await f.plan();
  const order = await purchaseOrder(f, user, planId);
  const attempt = await dispatched(f, user, order);
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: false } });
  const evidence = verifiedProof(attempt);
  assert.equal(await verifyEvidence(f, user, attempt, evidence), 'support_review');
  await verifyEvidence(f, user, attempt, evidence);
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
  const pendingPayment = await f.db.financialSms.findUniqueOrThrow({
    where: { receipt_id_event: { receipt_id: receipt.id, event: 'payment_confirmed' } },
  });
  assert.match(pendingPayment.message, /هنوز فعال نیست/);
  await f.db.subscriptionPlan.update({ where: { id: planId }, data: { is_active: true } });
  const call = await f.start();
  const approve = () => call(finance + '/orders/' + order.id + '/delivery-approvals', admin.token,
    { receiptId: receipt.id }, randomUUID());
  const [decision] = await Promise.all([
    approve(), synchronizeReceiptRefunds(f.db, receipt.id, refundVerifier(receipt, [externalRefund(receipt)])),
  ]);
  assert.ok(decision.status === 200 || decision.status === 409);
  const period = await f.db.subscriptionPeriod.findUnique({ where: { order_id: order.id } });
  if (period) assert.ok(period.revoked_at);
  assert.equal(await hasActiveSubscription(f.db, user.user_id, BigInt(Date.now()) * 1000n), false);
  assert.equal((await approve()).status, 409);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'refunded');
});

test('payment worker verifies externally supplied refunds without an admin-supplied success flag', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const order = await purchaseOrder(f, user, await f.plan());
  const attempt = await dispatched(f, user, order);
  await verifyEvidence(f, user, attempt, verifiedProof(attempt));
  const receipt = await f.db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
  const adapter = { ...mockGateway(), ...refundVerifier(receipt, [externalRefund(receipt)]) };
  const abort = new AbortController();
  const worker = runPaymentWorker(f.db, adapter, abort.signal, 100);
  try {
    for (let i = 0; i < 40; i++) {
      if (await f.db.paymentRefund.findUnique({ where: { receipt_id: receipt.id } })) break;
      await pause(50);
    }
    assert.equal(await f.db.paymentRefund.count({ where: { receipt_id: receipt.id } }), 1);
  } finally {
    abort.abort();
    await worker;
  }
});

test('checkout lists active plans at exact prices and lets only the owner cancel before paying', async t => {
  const f = await fixture(t);
  const [owner, other, active, disabled] = await Promise.all([f.user(), f.user(), f.plan(), f.plan({ is_active: false })]);
  const call = await f.start();
  const list = await call('/subscription-plans', null, undefined, undefined, 'GET');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.find(plan => plan.id === active), {
    id: active, name: 'طرح آزمایشی', term: 'three_months', priceToman: maxPrice.toString(),
  });
  assert.ok(!list.body.some(plan => plan.id === disabled));
  const order = await call(ordersPath, owner.token, { planId: active }, randomUUID());
  assert.equal(order.status, 201);
  const path = ordersPath + '/' + order.body.id;
  assert.equal((await call(path + '/cancel', other.token)).status, 404);
  assert.equal((await call(path + '/cancel', owner.token, { ignored: true })).status, 400);
  const cancellations = await Promise.all([call(path + '/cancel', owner.token), call(path + '/cancel', owner.token)]);
  assert.deepEqual(cancellations.map(result => result.status), [204, 204]);
  const history = await call(path, owner.token, undefined, undefined, 'GET');
  assert.equal(history.body.status, 'cancelled');
  assert.equal(history.body.paidAmountToman, null);
  assert.equal(await f.db.paymentAttempt.count({ where: { order_id: order.body.id } }), 0);
});

test('worker expiry closes overdue idle and legacy unknown orders while preserving live attempts', async t => {
  const f = await fixture(t);
  const owner = await f.user();
  const planId = await f.plan();
  const call = await f.start(mockGateway());
  const create = async () => {
    const result = await call(ordersPath, owner.token, { planId }, randomUUID());
    assert.equal(result.status, 201);
    return result.body.id;
  };
  const idle = await create();
  const started = await create();
  const live = await create();
  assert.equal((await call(paymentsPath(live), owner.token, undefined, randomUUID())).status, 201);
  const result = await call(ordersPath + '/' + started + '/payment-attempts', owner.token, undefined, randomUUID());
  assert.equal(result.status, 201);
  await f.db.paymentAttempt.update({ where: { id: result.body.id }, data: { status: 'unknown' } });
  assert.equal((await call(ordersPath + '/' + started + '/cancel', owner.token)).status, 409);
  await f.db.$transaction(async tx => {
    // Simulate the passage of time for the fixture orders without changing the server clock.
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.$executeRaw`UPDATE "SubscriptionOrder"
      SET created_at = statement_timestamp() - interval '16 minutes',
          payment_start_deadline = statement_timestamp() - interval '1 minute'
      WHERE id IN (${idle}::uuid, ${live}::uuid)`;
  });
  const { expireIdleSubscriptionOrders } = await import('../dist/subscription-orders/cancellation.js');
  await expireIdleSubscriptionOrders(f.db);
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: idle } })).status, 'expired');
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: started } })).status, 'expired');
  assert.equal((await f.db.subscriptionOrder.findUniqueOrThrow({ where: { id: live } })).status, 'pending');
  assert.equal((await f.db.paymentAttempt.findUniqueOrThrow({ where: { id: result.body.id } })).status, 'unknown');
});
