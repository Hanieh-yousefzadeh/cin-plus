import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { hashPassword } from '../dist/password.js';
import { startServer } from '../dist/server.js';

const empty = { firstName: null, lastName: null, birthDate: null, gender: null };

function isolatedUrl() {
  const value = process.env.TEST_DATABASE_URL;
  const url = URL.parse(value ?? '');
  if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)
      || url.hostname !== '127.0.0.1' || url.port !== '55433' || url.username !== 'cin_plus_test'
      || url.pathname !== '/cin_plus_test' || url.search || url.hash) {
    throw new Error('Set TEST_DATABASE_URL to the isolated local Compose test database.');
  }
  return value;
}

test('private profiles through HTTP and isolated PostgreSQL', { timeout: 25_000 }, async t => {
  const value = isolatedUrl();
  const db = getDatabase(value);
  const users = [];
  const deleted = [];
  let adminId;
  let shutdown;
  t.after(async () => {
    try {
      if (users.length) {
        await db.userProfile.deleteMany({ where: { account_id: { in: users } } });
        await db.authSession.deleteMany({ where: { user_id: { in: users } } });
        await db.loginAttempt.deleteMany({ where: { user_id: { in: users } } });
        await db.userAccount.deleteMany({ where: { id: { in: users }, deleted_at: null } });
      }
      if (deleted.length) {
        // The soft-delete guard is bypassed only to remove these test-owned rows.
        await db.$transaction(async tx => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await tx.userAccount.deleteMany({ where: { id: { in: deleted } } });
        });
      }
      if (adminId) {
        await db.authSession.deleteMany({ where: { admin_id: adminId } });
        await db.adminAccount.delete({ where: { id: adminId } });
      }
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const api = await startServer('127.0.0.1', 0, value);
  shutdown = api.shutdown;
  const base = `http://127.0.0.1:${api.server.address().port}`;
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);

  function request(path, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(base + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(6000),
    });
  }

  const get = (token, path = '/me/profile') => request(path, { token });
  const patch = (token, body, path = '/me/profile') => request(path, { method: 'PATCH', body, token });

  async function fixture() {
    const id = randomUUID();
    const username = `profile-${id}`;
    const email = `${username}@example.test`;
    await db.userAccount.create({ data: {
      id, username_key: username, registered_email_key: email, password_hash: passwordHash,
      mobile_key: '+98916' + randomInt(10_000_000).toString().padStart(7, '0'),
      mobile_verified_at: new Date(), status: 'active',
    } });
    users.push(id);
    const login = await request('/auth/login', { method: 'POST', body: { username, email, password } });
    assert.equal(login.status, 200);
    return { id, token: (await login.json()).token };
  }

  async function result(response, status) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }

  await t.test('missing profile is readable without creating a row; PATCH creates and updates nullable fields', async () => {
    const { id, token } = await fixture();
    assert.deepEqual(await result(await get(token), 200), empty);
    assert.equal(await db.userProfile.count({ where: { account_id: id } }), 0);
    const created = { ...empty, firstName: 'لیلا', lastName: 'فرهادی', birthDate: '2000-02-29' };
    assert.deepEqual(await result(await patch(token, { firstName: ' لیلا ', lastName: 'فرهادی', birthDate: '2000-02-29' }), 200),
      created);
    assert.deepEqual(await result(await get(token), 200), created);
    assert.deepEqual(await result(await patch(token, { lastName: null, gender: null }), 200), { ...created, lastName: null });
    assert.equal((await db.userProfile.findUniqueOrThrow({ where: { account_id: id } })).birth_date.toISOString(),
      '2000-02-29T00:00:00.000Z');
    assert.deepEqual(await result(await patch(token, { birthDate: null }), 200), { ...empty, firstName: 'لیلا' });
  });

  await t.test('identifiers from the client are rejected and each session only sees its own profile', async () => {
    const [owner, other] = [await fixture(), await fixture()];
    await result(await patch(owner.token, { firstName: 'مالک' }), 200);
    await result(await patch(other.token, { firstName: 'دیگر' }), 200);
    await result(await get(other.token, `/me/profile?accountId=${owner.id}`), 400);
    await result(await patch(other.token, { accountId: owner.id, firstName: 'changed' }), 400);
    await result(await patch(other.token, { firstName: 'changed' }, `/me/profile?account_id=${owner.id}`), 400);
    for (const field of ['password', 'password_hash', 'registered_email_key', 'status', 'imageKey']) {
      await result(await patch(owner.token, { [field]: 'forbidden' }), 400);
    }
    assert.deepEqual(await result(await get(owner.token), 200), { ...empty, firstName: 'مالک' });
    assert.deepEqual(await result(await get(other.token), 200), { ...empty, firstName: 'دیگر' });
  });

  await t.test('missing and admin sessions, blocked accounts and deleted accounts cannot use either endpoint', async () => {
    await result(await get(), 401);
    await result(await patch(undefined, { firstName: 'none' }), 401);
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    await db.adminAccount.create({ data: { id, username_key: `profile-admin-${id}`, password_hash: passwordHash } });
    adminId = id;
    await db.authSession.create({ data: {
      id: randomUUID(), admin_id: id, domain: 'admin', token_digest: createHash('sha256').update(token).digest(),
      created_at: new Date(), expires_at: new Date(Date.now() + 3_600_000),
    } });
    await result(await get(token), 401);
    await result(await patch(token, { firstName: 'admin' }), 401);
    assert.equal((await request('/admin/auth/logout', { method: 'POST', token })).status, 204);

    for (const status of ['blocked', 'deleted']) {
      const owner = await fixture();
      await result(await patch(owner.token, { firstName: 'حساب فعال' }), 200);
      await db.userAccount.update({ where: { id: owner.id }, data: {
        status, ...(status === 'blocked' ? { blocked_at: new Date() } : { deleted_at: new Date() }),
      } });
      if (status === 'deleted') deleted.push(owner.id);
      await result(await get(owner.token), 401);
      await result(await patch(owner.token, { firstName: 'rejected' }), 401);
      assert.equal((await db.userProfile.findUniqueOrThrow({ where: { account_id: owner.id } })).first_name, 'حساب فعال');
    }
  });

  for (const change of ['account blocked', 'session revoked']) {
    await t.test(`GET rejects a profile when concurrent authorization change commits: ${change}`, async () => {
      const { id, token } = await fixture();
      await result(await patch(token, { firstName: 'خصوصی' }), 200);
      let response;
      let finished = false;
      await db.$transaction(async tx => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        if (change === 'account blocked') {
          await tx.userAccount.update({ where: { id }, data: { status: 'blocked', blocked_at: new Date() } });
        } else {
          const token_digest = createHash('sha256').update(token).digest();
          await tx.authSession.update({ where: { token_digest }, data: { revoked_at: new Date() } });
        }

        // The middleware can still see the previous committed state while this write is pending.
        response = get(token);
        response.then(() => { finished = true; }, () => { finished = true; });
        const deadline = performance.now() + 3000;
        while (!finished && performance.now() < deadline) {
          const [{ waiting }] = await db.$queryRaw`
            SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))
            ) AS waiting
          `;
          if (waiting) return;
          await delay(15);
        }
        assert.ok(finished, 'expected the GET to wait for the concurrent authorization change');
      }, { isolationLevel: 'ReadCommitted' });

      assert.deepEqual(await result(await response, 401), { error: 'Authentication failed.' });
    });
  }

  await t.test('concurrent partial writes preserve both fields and the database enforces ownership', async () => {
    const { id, token } = await fixture();
    const responses = await Promise.all([
      patch(token, { firstName: 'آوا' }), patch(token, { lastName: 'بهار' }), patch(token, { birthDate: '1999-12-31' }),
    ]);
    for (const response of responses) await result(response, 200);
    assert.equal(await db.userProfile.count({ where: { account_id: id } }), 1);
    assert.deepEqual(await result(await get(token), 200),
      { ...empty, firstName: 'آوا', lastName: 'بهار', birthDate: '1999-12-31' });
    await assert.rejects(db.userProfile.create({ data: { account_id: id } }), { code: 'P2002' });
    await assert.rejects(db.userProfile.create({ data: { account_id: randomUUID() } }), { code: 'P2003' });
  });

  await t.test('invalid date, gender type and unknown fields cannot write to the database', async () => {
    const { id, token } = await fixture();
    for (const body of [
      {}, { birthDate: '9999-12-31' }, { birthDate: '2024-02-30' }, { gender: 42 }, { gender: 'non-empty' }, { profileId: id },
    ]) {
      await result(await patch(token, body), 400);
    }
    assert.equal(await db.userProfile.count({ where: { account_id: id } }), 0);
  });
});
