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

async function createSession(db, owner, domain, expiresAt = new Date(Date.now() + 120000)) {
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    id: randomUUID(), domain, ...(domain === 'admin' ? { admin_id: owner } : { user_id: owner }),
    token_digest: createHash('sha256').update(token).digest(),
    created_at: new Date(Date.now() - 10000), expires_at: expiresAt,
  } });
  return token;
}

test('support tickets on isolated PostgreSQL', { timeout: 45000 }, async t => {
  const db = await isolatedDatabase();
  const users = [randomUUID(), randomUUID()];
  const adminId = randomUUID();
  let http;
  t.after(async () => {
    try {
      const tickets = await db.supportConversation.findMany({ where: { owner_user_id: { in: users } }, select: { id: true } });
      await db.supportMessage.deleteMany({ where: { conversation_id: { in: tickets.map(row => row.id) } } });
      await db.supportConversation.deleteMany({ where: { owner_user_id: { in: users } } });
      await db.authSession.deleteMany({ where: { OR: [{ user_id: { in: users } }, { admin_id: adminId }] } });
      await db.userAccount.deleteMany({ where: { id: { in: users }, deleted_at: null } });
      await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.userAccount.deleteMany({ where: { id: { in: users }, deleted_at: { not: null } } });
      });
      await db.adminAccount.deleteMany({ where: { id: adminId } });
    } finally {
      if (http) await http.shutdown();
      else await disconnectDatabase();
    }
  });
  for (const user of users) await createAccount(db, user);
  const [first, second] = await Promise.all(users.map(user => createSession(db, user, 'user')));
  await db.adminAccount.create({ data: { id: adminId, username_key: 'support-fixture', password_hash: 'fixture' } });
  const admin = await createSession(db, adminId, 'admin');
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
  const mine = '/me/support/tickets';
  const managed = '/admin/support/tickets';
  const create = (token, body = 'سلام') => call(mine, 'POST', token, { body });
  let id;
  let next;

  await t.test('validates and allows only one concurrent creation with one first message', async () => {
    assert.equal((await create()).status, 401);
    assert.equal((await create(admin)).status, 401);
    assert.equal((await create(first, ' \n\t ')).status, 400);
    assert.equal((await call(mine, 'POST', first, { body: 'valid', subject: 'extra' })).status, 400);
    const results = await Promise.all([create(first), create(first)]);
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    const created = results.find(result => result.status === 201);
    id = created.body.id;
    assert.equal(created.body.status, 'OPEN');
    assert.equal(created.body.message.body, 'سلام');
    assert.equal(created.cache, 'no-store');
    assert.equal(await db.supportMessage.count({ where: { conversation_id: id } }), 1);
  });

  await t.test('database rejects invalid sender, whitespace message, and a second open row', async () => {
    const message = { conversation_id: id, body: 'valid' };
    for (const sender of [{}, { sender_user_id: users[1] }, { sender_user_id: users[0], sender_admin_id: adminId },
      { sender_user_id: users[0], body: ' \n' }]) {
      await assert.rejects(db.supportMessage.create({ data: { id: randomUUID(), ...message, ...sender } }));
    }
    await assert.rejects(db.supportConversation.create({ data: { id: randomUUID(), owner_user_id: users[0] } }), { code: 'P2002' });
  });

  await t.test('separates ownership and administrator privileges', async () => {
    assert.equal((await call(managed, 'GET', first)).status, 401);
    assert.equal((await call(mine + '/' + id, 'GET', second)).status, 404);
    assert.equal((await call(mine + '/' + id + '/messages', 'POST', second, { body: 'other' })).status, 404);
    assert.equal((await call(mine + '/' + id + '/reopen', 'POST', second)).status, 404);
    assert.equal((await call(managed + '/' + id, 'GET', admin)).status, 200);
  });

  await t.test('serializes close, reopen and concurrent message writes', async () => {
    const [close, send] = await Promise.all([
      call(managed + '/' + id + '/close', 'POST', admin),
      call(mine + '/' + id + '/messages', 'POST', first, { body: 'racing write' }),
    ]);
    assert.equal(close.status, 204);
    assert.ok([201, 409].includes(send.status));
    assert.equal(await db.supportMessage.count({ where: { conversation_id: id } }), send.status === 201 ? 2 : 1);
    for (const [path, token] of [[mine, first], [managed, admin]]) {
      assert.equal((await call(path + '/' + id + '/messages', 'POST', token, { body: 'closed' })).status, 409);
      assert.equal((await call(path + '/' + id + '/messages', 'GET', token)).status, 200);
    }
    next = (await create(first, 'new')).body.id;
    assert.equal((await call(mine + '/' + id + '/reopen', 'POST', first)).status, 409);
    assert.equal((await db.supportConversation.findUnique({ where: { id } })).status, 'CLOSED');
    assert.equal((await call(managed + '/' + next + '/close', 'POST', admin)).status, 204);
    const opens = await Promise.all([id, next].map(ticket => call(mine + '/' + ticket + '/reopen', 'POST', first)));
    assert.deepEqual(opens.map(result => result.status).sort(), [204, 409]);
    const open = opens[0].status === 204 ? id : next;
    assert.equal((await call(managed + '/' + open + '/messages', 'POST', admin, { body: 'پاسخ' })).body.sender, 'admin');
    const history = await call(mine + '/' + open + '/messages?limit=1', 'GET', first);
    const page = await call(mine + '/' + open + '/messages?after=' + history.body.nextCursor, 'GET', first);
    assert.equal(history.body.items[0].sender, 'user');
    assert.equal(page.body.items.at(-1).body, 'پاسخ');
    const tickets = await call(mine + '?limit=1', 'GET', first);
    assert.equal(tickets.body.items[0].id, next);
    assert.equal((await call(mine + '?after=' + tickets.body.nextCursor, 'GET', first)).body.items[0].id, id);
  });

  await t.test('soft deletion masks only identity and keeps admin history readable', async () => {
    assert.equal((await call('/admin/users/' + users[0], 'DELETE', admin)).status, 204);
    assert.equal((await call(mine + '/' + id, 'GET', first)).status, 401);
    const result = await call(managed + '/' + id, 'GET', admin);
    assert.deepEqual(result.body.requester, { label: 'حساب حذف‌شده' });
    const history = await call(managed + '/' + id + '/messages', 'GET', admin);
    assert.equal(history.body.items[0].body, 'سلام');
    assert.ok(!JSON.stringify([result, history]).includes(users[0]));
  });
});
