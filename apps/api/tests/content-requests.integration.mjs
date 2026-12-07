import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { finalizeRequestGroup } from '../dist/content-requests/admin-service.js';
import { contentRequestInput } from '../dist/content-requests/input.js';
import { submitContentRequest } from '../dist/content-requests/service.js';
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

async function raceWithGroupLock(db, acquire, request) {
  const ready = Promise.withResolvers();
  const first = db.$transaction(async tx => {
    const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
    await acquire(tx);
    ready.resolve();
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const [{ blocked }] = await tx.$queryRaw`
        SELECT EXISTS (
          SELECT FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))
        ) AS blocked
      `;
      if (blocked) return;
      await delay(15);
    }
    assert.fail('The second operation did not wait for the first transaction');
  }, { timeout: 8000 });
  first.catch(ready.reject);
  const [, response] = await Promise.all([first, ready.promise.then(request)]);
  return response;
}

test('Content requests through HTTP on isolated PostgreSQL', { timeout: 45000 }, async t => {
  const db = await isolatedDatabase();
  const prefix = 'request-' + randomUUID() + '-';
  const users = [randomUUID(), randomUUID()];
  const adminId = randomUUID();
  let http;
  t.after(async () => {
    try {
      await db.contentRequest.deleteMany({ where: { account_id: { in: users } } });
      await db.contentRequestGroup.deleteMany({ where: { normalized_title: { startsWith: prefix } } });
      await db.authSession.deleteMany({ where: { OR: [{ user_id: { in: users } }, { admin_id: adminId }] } });
      await db.userAccount.deleteMany({ where: { id: { in: users }, deleted_at: null } });
      // The isolated Compose role can clean up only this test's soft-deleted fixtures.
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
  await db.adminAccount.create({ data: { id: adminId, username_key: 'content-request-http', password_hash: 'fixture' } });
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
  const path = '/me/content-requests';
  const submit = (token, body) => call(path, 'POST', token, body);

  await t.test('submission requires a valid user and exposes no history or status', async () => {
    const body = { title: prefix + 'hidden', kind: 'movie' };
    assert.equal((await submit(undefined, body)).status, 401);
    assert.equal((await submit(admin, body)).status, 401);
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

  const adminPath = '/admin/content-requests';
  const detail = id => adminPath + '/' + id + '/requests';
  const status = id => adminPath + '/' + id + '/status';
  const decide = (id, target) => call(status(id), 'PATCH', admin, { status: target });
  const groupsFor = normalizedTitle => db.contentRequestGroup.findMany({
    where: { normalized_title: normalizedTitle }, include: { requests: true },
  });

  await t.test('admin endpoints reject user sessions and invalid targets', async () => {
    const id = randomUUID();
    for (const token of [undefined, 'invalid', first]) {
      assert.equal((await call(adminPath, 'GET', token)).status, 401);
      assert.equal((await call(detail(id), 'GET', token)).status, 401);
      assert.equal((await call(status(id), 'PATCH', token, { status: 'accepted' })).status, 401);
    }
    assert.equal((await call(adminPath + '?after=bad', 'GET', admin)).status, 400);
    assert.equal((await call(detail('bad'), 'GET', admin)).status, 400);
    assert.equal((await decide('bad', 'accepted')).status, 400);
    assert.equal((await decide(id, 'pending')).status, 400);
    assert.equal((await decide(id, 'accepted')).status, 404);
    assert.equal((await call(detail(id), 'GET', admin)).status, 404);
  });

  await t.test('admin ranking and requester lists paginate deterministically', async () => {
    const groups = [];
    let cursor;
    do {
      const page = await call(adminPath + '?limit=2' + (cursor ? '&after=' + encodeURIComponent(cursor) : ''), 'GET', admin);
      assert.equal(page.status, 200);
      assert.equal(page.cache, 'no-store');
      assert.ok(page.body.items.length <= 2);
      groups.push(...page.body.items);
      cursor = page.body.nextCursor;
      assert.ok(groups.length < 100);
    } while (cursor);
    assert.equal(new Set(groups.map(group => group.id)).size, groups.length);
    assert.deepEqual(groups, [...groups].sort((a, b) => b.requestCount - a.requestCount || a.id.localeCompare(b.id)));
    const match = groups.find(group => group.normalized_title === prefix + 'café' && group.kind === 'movie' && group.year === null);
    assert.equal(match.requestCount, 2);
    assert.equal(match.status, 'pending');
    const head = await call(detail(match.id) + '?limit=1', 'GET', admin);
    assert.equal(head.status, 200);
    assert.equal(head.body.items.length, 1);
    const tail = await call(detail(match.id) + '?limit=1&after=' + head.body.nextCursor, 'GET', admin);
    assert.equal(tail.status, 200);
    assert.equal(tail.body.items.length, 1);
    assert.equal(tail.body.nextCursor, null);
    assert.ok(head.body.items[0].id < tail.body.items[0].id);
    const entries = [...head.body.items, ...tail.body.items];
    assert.deepEqual(entries.map(entry => entry.requester.username).sort(), users.map(id => 'request-' + id).sort());
    for (const entry of entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['created_at', 'description', 'id', 'requester', 'title']);
      assert.deepEqual(Object.keys(entry.requester), ['username']);
    }
  });

  await t.test('competing decisions preserve the first decision, its audit fields, and the catalog', async () => {
    const input = { title: prefix + 'decision', kind: 'series' };
    const catalogCount = await db.catalogItem.count();
    assert.equal((await submit(first, input)).status, 201);
    const [group] = await groupsFor(input.title);
    assert.equal((await decide(group.id, 'pending')).status, 400);
    const decisions = await Promise.all([decide(group.id, 'accepted'), decide(group.id, 'rejected')]);
    assert.deepEqual(decisions.map(entry => entry.status).sort(), [204, 409]);
    const winner = decisions[0].status === 204 ? 'accepted' : 'rejected';
    const saved = await db.contentRequestGroup.findUnique({ where: { id: group.id } });
    assert.equal(saved.status, winner);
    assert.equal(saved.decided_by, adminId);
    assert.ok(saved.decided_at instanceof Date);
    assert.equal((await decide(group.id, winner)).status, 409);
    assert.deepEqual(await db.contentRequestGroup.findUnique({ where: { id: group.id } }), saved);
    assert.equal((await submit(first, input)).status, 201);
    const groups = await groupsFor(input.title);
    assert.equal(groups.length, 2);
    assert.equal(groups.find(entry => entry.status === winner).requests.length, 1);
    const pending = groups.find(entry => entry.status === 'pending');
    assert.equal(pending.requests.length, 1);
    assert.equal((await decide(pending.id, 'accepted')).status, 204);
    assert.equal(await db.catalogItem.count(), catalogCount);
  });

  await t.test('finalization winning the row lock sends the concurrent submission to a fresh pending group', async () => {
    const input = { title: prefix + 'admin-first', kind: 'movie', year: 2001 };
    assert.equal((await submit(first, input)).status, 201);
    const [prior] = await groupsFor(input.title);
    const response = await raceWithGroupLock(db,
      tx => finalizeRequestGroup(tx, adminId, prior.id, 'accepted'),
      () => submit(second, input));
    assert.equal(response.status, 201);
    const groups = await groupsFor(input.title);
    assert.equal(groups.length, 2);
    const finalized = groups.find(group => group.id === prior.id);
    const pending = groups.find(group => group.status === 'pending');
    assert.equal(finalized.status, 'accepted');
    assert.deepEqual(finalized.requests.map(request => request.account_id), [users[0]]);
    assert.deepEqual(pending.requests.map(request => request.id), [response.body.id]);
    assert.equal(pending.requests[0].account_id, users[1]);
    assert.equal(await db.catalogItem.count({ where: { title: input.title } }), 0);
  });

  await t.test('submission winning the row lock is included in the group that is finalized', async () => {
    const input = { title: prefix + 'submit-first', kind: 'series' };
    assert.equal((await submit(first, input)).status, 201);
    const [prior] = await groupsFor(input.title);
    const response = await raceWithGroupLock(db,
      tx => submitContentRequest(tx, users[1], contentRequestInput(input)),
      () => decide(prior.id, 'rejected'));
    assert.equal(response.status, 204);
    const [group, ...others] = await groupsFor(input.title);
    assert.deepEqual(others, []);
    assert.equal(group.status, 'rejected');
    assert.deepEqual(group.requests.map(request => request.account_id).sort(), [...users].sort());
  });

  await t.test('soft deletion preserves history and masks the requester', async () => {
    const input = { title: prefix + 'deleted', kind: 'movie' };
    const receipt = await submit(second, input);
    assert.equal(receipt.status, 201);
    const [group] = await groupsFor(input.title);
    const removed = await call('/admin/users/' + users[1], 'DELETE', admin);
    assert.equal(removed.status, 204);
    assert.equal((await submit(second, input)).status, 401);
    const response = await call(detail(group.id), 'GET', admin);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.items.map(entry => [entry.id, entry.requester]), [
      [receipt.body.id, { label: 'حساب حذف‌شده' }],
    ]);
    const body = JSON.stringify(response.body);
    assert.ok(!body.includes(users[1]));
    assert.ok(!body.includes('email') && !body.includes('mobile'));
    assert.equal(await db.contentRequest.count({ where: { id: receipt.body.id, account_id: users[1] } }), 1);
  });
});
