import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { disconnectDatabase, getDatabase } from '../src/database.ts';
import { startHttpServer } from '../src/server.ts';

async function isolatedDatabase() {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash);
  const db = getDatabase(url.href);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });
  return db;
}

test('Subscription plan constraints reject non-positive prices and unsupported terms in PostgreSQL', async t => {
  const db = await isolatedDatabase();
  t.after(disconnectDatabase);
  const hasState = (error, state) =>
    error.code === 'P2010' && error.meta?.driverAdapterError?.cause?.originalCode === state;
  for (const price of [0n, -1n]) {
    await assert.rejects(db.$executeRaw`
      INSERT INTO "SubscriptionPlan" (id, name, term, price_toman, is_active)
      VALUES (${randomUUID()}::uuid, 'fixture', 'one_month', ${price}, false)
    `, error => hasState(error, '23514')
      && /SubscriptionPlan_price_toman_check/.test(error.meta.driverAdapterError.cause.originalMessage));
  }
  await assert.rejects(db.$executeRaw`
    INSERT INTO "SubscriptionPlan" (id, name, term, price_toman, is_active)
    VALUES (${randomUUID()}::uuid, 'fixture', 'unsupported', 1, false)
  `, error => hasState(error, '22P02'));
});

test('Super Admin manages subscription plans through HTTP on isolated PostgreSQL', { timeout: 30000 }, async t => {
  const db = await isolatedDatabase();
  const prefix = 'plan-' + randomUUID();
  const admin = randomUUID();
  const user = randomUUID();
  let http;
  t.after(async () => {
    try {
      await db.subscriptionPlan.deleteMany({ where: { name: { startsWith: prefix } } });
      await db.authSession.deleteMany({ where: { OR: [{ admin_id: admin }, { user_id: user }] } });
      await db.adminAccount.deleteMany({ where: { id: admin } });
      await db.userAccount.deleteMany({ where: { id: user } });
    } finally {
      if (http) await http.shutdown();
      else await disconnectDatabase();
    }
  });
  await db.adminAccount.create({ data: { id: admin, username_key: prefix, password_hash: 'fixture' } });
  await db.userAccount.create({ data: {
    id: user, username_key: prefix, mobile_key: user, mobile_verified_at: new Date(),
    registered_email_key: user + '@example.test', password_hash: 'fixture', status: 'active',
  } });
  async function session(domain, { expired = false, revoked = false } = {}) {
    const token = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: {
      id: randomUUID(), domain, ...(domain === 'admin' ? { admin_id: admin } : { user_id: user }),
      token_digest: createHash('sha256').update(token).digest(),
      created_at: new Date(Date.now() - 60000), expires_at: new Date(Date.now() + (expired ? -1000 : 120000)),
      revoked_at: revoked ? new Date() : null,
    } });
    return token;
  }

  const [superAdmin, ordinary, expired, revoked] = await Promise.all([
    session('admin'), session('user'), session('admin', { expired: true }), session('admin', { revoked: true }),
  ]);
  http = await startHttpServer('127.0.0.1', 0, createApp(), disconnectDatabase);
  const base = 'http://127.0.0.1:' + http.server.address().port + '/admin/subscription-plans';
  async function call(method, token, body, id) {
    const response = await fetch(id ? base + '/' + id : base, {
      method, signal: AbortSignal.timeout(7000),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const input = { name: prefix + '-z', term: 'one_month', priceToman: '9223372036854775807', isActive: false };
  const artwork = shade => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${shade}"/></svg>`)
    .toString('base64');
  const initialIconSvg = artwork('#222');
  const replacementIconSvg = artwork('#eee');
  const created = [];
  for (const data of [input, { ...input, isActive: true }, { ...input, term: 'three_months' },
    { ...input, name: prefix + '-a', term: 'one_year', icon: 'diamond', iconSvg: initialIconSvg }]) {
    const result = await call('POST', superAdmin, data);
    assert.equal(result.status, 201);
    assert.match(result.body.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(result.body, { id: result.body.id, ...data });
    created.push(result.body);
  }
  const list = async () => {
    const result = await call('GET', superAdmin);
    assert.equal(result.status, 200);
    return result.body.filter(plan => plan.name.startsWith(prefix));
  };
  const expected = [...created.slice(0, 2).sort((a, b) => a.id.localeCompare(b.id)), created[2], created[3]];
  assert.deepEqual(await list(), expected);
  const id = created[0].id;
  for (const token of [undefined, ordinary, expired, revoked, randomBytes(32).toString('base64url')]) {
    assert.equal((await call('GET', token)).status, 401);
    assert.equal((await call('POST', token, input)).status, 401);
    assert.equal((await call('PATCH', token, { isActive: true }, id)).status, 401);
  }

  const { isActive: _omitStatus, ...withoutStatus } = input;
  const { name: _omitName, ...withoutName } = input;
  for (const body of [withoutStatus, withoutName, { ...input, name: '' }, { ...input, term: 'year' },
    { ...input, priceToman: '0' }, { ...input, priceToman: '-2' }, { ...input, priceToman: '1.0' },
    { ...input, priceToman: 10 }, { ...input, priceToman: '9223372036854775808' }, { ...input, id }]) {
    assert.equal((await call('POST', superAdmin, body)).status, 400);
  }
  for (const body of [{}, { isActive: false, priceToman: '0' }, { unknown: true }]) {
    assert.equal((await call('PATCH', superAdmin, body, id)).status, 400);
  }
  assert.equal((await call('PATCH', superAdmin, { isActive: true }, 'bad-id')).status, 400);
  assert.equal((await call('PATCH', superAdmin, { isActive: true }, randomUUID())).status, 404);
  assert.deepEqual(await list(), expected);

  const edited = { name: prefix + '-edited', term: 'one_year', priceToman: '9007199254740993', isActive: true,
    icon: 'crown_filled', iconSvg: initialIconSvg };
  assert.deepEqual(await call('PATCH', superAdmin, { ...edited, name: ' ' + edited.name + ' ' }, id),
    { status: 200, body: { id, ...edited } });
  const publicResponse = await fetch(new URL('/subscription-plans', base));
  assert.equal(publicResponse.status, 200);
  const publicPlans = (await publicResponse.json()).filter(plan => plan.name.startsWith(prefix));
  assert.deepEqual(publicPlans.map(plan => plan.term), ['one_month', 'one_year']);
  assert.equal(publicPlans[1].icon, 'crown_filled');
  assert.equal(publicPlans[1].iconSvg, initialIconSvg);
  assert.deepEqual(await call('PATCH', superAdmin, { isActive: false }, id),
    { status: 200, body: { id, ...edited, isActive: false } });
  assert.equal((await db.subscriptionPlan.findUniqueOrThrow({ where: { id } })).price_toman, 9007199254740993n);
  assert.equal((await db.subscriptionPlan.findUniqueOrThrow({ where: { id } })).icon, 'crown_filled');
  assert.equal((await call('PATCH', superAdmin, { icon: null }, id)).body.icon, undefined);
  assert.equal((await db.subscriptionPlan.findUniqueOrThrow({ where: { id } })).icon, null);
  const replacement = await call('PATCH', superAdmin, { iconSvg: replacementIconSvg }, id);
  assert.equal(replacement.status, 200);
  assert.equal(replacement.body.iconSvg, replacementIconSvg);
  assert.equal(Buffer.from((await db.subscriptionPlan.findUniqueOrThrow({ where: { id } })).icon_svg).toString('base64'), replacementIconSvg);
});

test('permanent plan deletion requires an admin and preserves referenced orders in PostgreSQL', { timeout: 30000 }, async t => {
  const db = await isolatedDatabase();
  const [admin, user, unused, inUse, order, sessionId] = Array.from({ length: 6 }, () => randomUUID());
  const now = Date.now();
  let http;

  t.after(async () => {
    try {
      await db.subscriptionOrder.deleteMany({ where: { id: order } });
      await db.subscriptionPlan.deleteMany({ where: { id: { in: [unused, inUse] } } });
      await db.authSession.deleteMany({ where: { id: sessionId } });
      await db.adminAccount.deleteMany({ where: { id: admin } });
      await db.userAccount.deleteMany({ where: { id: user } });
    } finally {
      if (http) await http.shutdown();
      else await disconnectDatabase();
    }
  });

  await db.adminAccount.create({ data: { id: admin, username_key: admin, password_hash: 'fixture' } });
  await db.userAccount.create({ data: {
    id: user, username_key: user, mobile_key: user, mobile_verified_at: new Date(now),
    registered_email_key: user + '@example.test', password_hash: 'fixture', status: 'active',
  } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    id: sessionId, domain: 'admin', admin_id: admin, token_digest: createHash('sha256').update(token).digest(),
    created_at: new Date(now), expires_at: new Date(now + 120000),
  } });
  await db.subscriptionPlan.createMany({ data: [unused, inUse].map(id => ({
    id, name: id, term: 'one_month', price_toman: 100n, is_active: true,
  })) });
  await db.subscriptionOrder.create({ data: {
    id: order, user_id: user, plan_id: inUse, plan_name_snapshot: inUse, term_snapshot: 'one_month',
    amount_snapshot: 100n, unit_snapshot: 'toman', status: 'pending', created_at: new Date(now),
    payment_start_deadline: new Date(now + 15 * 60 * 1000),
  } });

  http = await startHttpServer('127.0.0.1', 0, createApp(), disconnectDatabase);
  const base = 'http://127.0.0.1:' + http.server.address().port + '/admin/subscription-plans/';
  const remove = (id, authorized = true) => fetch(base + id, {
    method: 'DELETE', headers: authorized ? { Authorization: 'Bearer ' + token } : {},
  });
  assert.equal((await remove(unused, false)).status, 401);
  assert.equal((await remove(inUse)).status, 409);
  assert.ok(await db.subscriptionOrder.findUnique({ where: { id: order }, select: { id: true } }));
  assert.ok(await db.subscriptionPlan.findUnique({ where: { id: inUse }, select: { is_active: true } }).then(plan => plan?.is_active));
  assert.equal((await remove(unused)).status, 204);
  assert.equal(await db.subscriptionPlan.findUnique({ where: { id: unused }, select: { id: true } }), null);
  assert.equal((await remove(unused)).status, 404);
});
