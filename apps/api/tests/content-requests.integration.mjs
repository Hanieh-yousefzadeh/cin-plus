import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../dist/app.js';
import { startHttpServer } from '../dist/server.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';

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

async function createAccount(db, id) {
  return db.userAccount.create({ data: {
    id, username_key: 'request-' + id, mobile_key: id, mobile_verified_at: new Date(),
    registered_email_key: id + '@example.test', password_hash: 'fixture', status: 'active',
  } });
}

test('Content request constraints on isolated PostgreSQL', async t => {
  const db = await isolatedDatabase();
  const title = 'fixture-' + randomUUID();
  const account = randomUUID();
  const admin = randomUUID();
  t.after(async () => {
    try {
      await db.contentRequest.deleteMany({ where: { account_id: account } });
      await db.contentRequestGroup.deleteMany({ where: { normalized_title: title } });
      await db.userAccount.deleteMany({ where: { id: account } });
      await db.adminAccount.deleteMany({ where: { id: admin } });
    } finally {
      await disconnectDatabase();
    }
  });
  await createAccount(db, account);
  await db.adminAccount.create({ data: { id: admin, username_key: 'request-fixture', password_hash: 'fixture' } });
  const group = (kind = 'movie', year) => ({ id: randomUUID(), normalized_title: title, kind, year });
  const pending = await db.contentRequestGroup.create({ data: group() });
  await assert.rejects(db.contentRequestGroup.create({ data: group() }), { code: 'P2002' });
  await db.contentRequestGroup.create({ data: group('series') });
  await db.contentRequestGroup.create({ data: group('movie', 2002) });
  await db.contentRequestGroup.create({ data: group('movie', 2003) });
  await assert.rejects(db.contentRequestGroup.create({ data: group('movie', 2002) }), { code: 'P2002' });
  const request = { account_id: account, group_id: pending.id, title };
  await db.contentRequest.create({ data: { ...request, id: randomUUID() } });
  await assert.rejects(db.contentRequest.create({ data: { ...request, id: randomUUID() } }), { code: 'P2002' });
  for (const invalid of [{ account_id: randomUUID() }, { group_id: randomUUID() }]) {
    await assert.rejects(db.contentRequest.create({ data: { ...request, ...invalid, id: randomUUID() } }), { code: 'P2003' });
  }
  await assert.rejects(db.contentRequestGroup.update({ where: { id: pending.id }, data: { status: 'accepted' } }), error => error.code === 'P2004' || error.meta?.driverAdapterError?.cause?.originalCode === '23514');
  await db.contentRequestGroup.update({ where: { id: pending.id }, data: {
    status: 'accepted', decided_at: new Date(), decided_by: admin,
  } });
  assert.notEqual((await db.contentRequestGroup.create({ data: group() })).id, pending.id);
  await assert.rejects(db.userAccount.delete({ where: { id: account } }), { code: 'P2003' });
  const rollback = new Error('Roll back fixture soft deletion');
  await assert.rejects(db.$transaction(async tx => {
    await tx.userAccount.update({ where: { id: account }, data: { status: 'deleted', deleted_at: new Date() } });
    assert.equal(await tx.contentRequest.count({ where: { account_id: account, group_id: pending.id } }), 1);
    throw rollback;
  }), error => error === rollback);
});

async function createSession(db, owner, domain, expiresAt = new Date(Date.now() + 120000)) {
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    id: randomUUID(), domain, ...(domain === 'admin' ? { admin_id: owner } : { user_id: owner }),
    token_digest: createHash('sha256').update(token).digest(),
    created_at: new Date(Date.now() - 10000), expires_at: expiresAt,
  } });
  return token;
}

test('Content requests through HTTP on isolated PostgreSQL', { timeout: 45000 }, async t => {
  const db = await isolatedDatabase();
  const prefix = 'request-' + randomUUID() + '-';
  const users = [randomUUID(), randomUUID()];
  let http;
  t.after(async () => {
    try {
      await db.contentRequest.deleteMany({ where: { account_id: { in: users } } });
      await db.contentRequestGroup.deleteMany({ where: { normalized_title: { startsWith: prefix } } });
      await db.authSession.deleteMany({ where: { user_id: { in: users } } });
      await db.userAccount.deleteMany({ where: { id: { in: users } } });
    } finally {
      if (http) await http.shutdown();
      else await disconnectDatabase();
    }
  });
  for (const user of users) await createAccount(db, user);
  const [first, second] = await Promise.all(users.map(user => createSession(db, user, 'user')));
  http = await startHttpServer('127.0.0.1', 0, createApp(), disconnectDatabase);
  const base = 'http://127.0.0.1:' + http.server.address().port;
  async function call(path, method, token, body) {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(10000), headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, cache: response.headers.get('cache-control'),
      body: response.headers.get('content-type')?.includes('application/json') ? await response.json() : null };
  }
  const path = '/me/content-requests';
  const submit = (token, body) => call(path, 'POST', token, body);

  await t.test('submission requires a valid user and exposes no history or status', async () => {
    const body = { title: prefix + 'hidden', kind: 'movie' };
    assert.equal((await submit(undefined, body)).status, 401);
    assert.equal((await submit('invalid', body)).status, 401);
    const expired = await createSession(db, users[0], 'user', new Date(Date.now() - 1000));
    assert.equal((await submit(expired, body)).status, 401);
    assert.equal((await submit(first, { ...body, kind: 'episode' })).status, 400);
    assert.equal((await submit(first, { ...body, accountId: users[1] })).status, 400);
    assert.equal((await call(path, 'GET', first)).status, 404);
    await db.userAccount.update({ where: { id: users[1] }, data: { status: 'blocked', blocked_at: new Date() } });
    assert.equal((await submit(second, body)).status, 401);
    await db.userAccount.update({ where: { id: users[1] }, data: { status: 'active', blocked_at: null } });
    assert.equal(await db.contentRequestGroup.count({ where: { normalized_title: body.title } }), 0);
  });

  await t.test('group identity uses normalized title, kind, and optional year', async () => {
    const title = prefix + 'Café';
    const input = { title, kind: 'movie', description: 'اصل' };
    const created = await submit(first, input);
    assert.equal(created.status, 201);
    assert.equal(created.cache, 'no-store');
    assert.deepEqual(Object.keys(created.body), ['id']);
    const duplicate = await submit(first, { ...input, title: '  ' + prefix + 'CAFE\u0301 ', description: 'ignored' });
    assert.equal(duplicate.status, 200);
    assert.deepEqual(duplicate.body, created.body);
    assert.equal((await submit(second, { ...input, title: title.toUpperCase() })).status, 201);
    for (const different of [{ kind: 'series' }, { year: 2000 }, { year: 2001 }]) {
      assert.equal((await submit(first, { ...input, ...different })).status, 201);
    }
    const groups = await db.contentRequestGroup.findMany({
      where: { normalized_title: title.toLowerCase() }, include: { requests: true },
    });
    assert.equal(groups.length, 4);
    const original = groups.find(group => group.kind === 'movie' && group.year === null);
    assert.equal(original.requests.length, 2);
    const own = original.requests.find(request => request.id === created.body.id);
    assert.deepEqual([own.account_id, own.title, own.description], [users[0], title, 'اصل']);
  });

  await t.test('concurrent duplicate submissions return one shared receipt', async () => {
    const body = { title: prefix + 'concurrent', kind: 'movie' };
    const result = await Promise.all(Array.from({ length: 5 }, () => submit(first, body)));
    assert.deepEqual(result.map(entry => entry.status).sort(), [200, 200, 200, 200, 201]);
    assert.equal(new Set(result.map(entry => entry.body.id)).size, 1);
    assert.equal(await db.contentRequest.count({ where: { group: { normalized_title: body.title } } }), 1);
  });
});
