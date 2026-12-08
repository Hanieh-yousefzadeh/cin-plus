import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { deleteUserAccount, setUserBlocked } from '../dist/admin-users/service.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { Prisma } from '../dist/generated/prisma/client.js';
import { hashPassword } from '../dist/password.js';
import { startServer } from '../dist/server.js';

const password = 'test-only-admin-blocking-password';
const unauthorized = { status: 401, body: { error: 'Authentication failed.' } };
const success = { status: 204, body: null };
const digest = value => createHash('sha256').update(value).digest();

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

test('admin user status changes through HTTP and isolated PostgreSQL', { timeout: 35_000 }, async t => {
  const url = isolatedUrl();
  const db = getDatabase(url);
  const users = [];
  const deleted = [];
  let adminId;
  let shutdown;
  t.after(async () => {
    try {
      const ids = { in: users };
      await db.authSession.deleteMany({ where: { user_id: ids } });
      await db.loginAttempt.deleteMany({ where: { user_id: ids } });
      await db.authChallenge.deleteMany({ where: { account_id: ids } });
      await db.userProfile.deleteMany({ where: { account_id: ids } });
      await db.userAccount.deleteMany({ where: { id: { in: users.filter(id => !deleted.includes(id)) } } });
      if (deleted.length) {
        await db.$transaction(async tx => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await tx.userAccount.deleteMany({ where: { id: { in: deleted } } });
        });
      }
      if (adminId) {
        await db.authSession.deleteMany({ where: { admin_id: adminId } });
        await db.loginAttempt.deleteMany({ where: { admin_id: adminId } });
        await db.adminAccount.delete({ where: { id: adminId } });
      }
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const api = await startServer('127.0.0.1', 0, url);
  shutdown = api.shutdown;
  const base = `http://127.0.0.1:${api.server.address().port}`;
  const passwordHash = await hashPassword(password);
  const admin = await db.adminAccount.create({ data: {
    id: randomUUID(), username_key: `blocking-admin-${randomUUID()}`, password_hash: passwordHash,
  } });
  adminId = admin.id;

  async function post(path, { token, body, method = 'POST' } = {}) {
    const response = await fetch(base + path, {
      method, signal: AbortSignal.timeout(8000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  async function adminSession() {
    const result = await post('/admin/auth/login', { body: { identifier: admin.username_key, password } });
    assert.equal(result.status, 200);
    return result.body.token;
  }
  const change = (action, id, token, body) => action === 'delete'
    ? post(`/admin/users/${id}`, { method: 'DELETE', token, body })
    : post(`/admin/users/${id}/${action}`, { token, body });
  const login = user => post('/auth/login', { body: { username: user.username, email: user.email, password } });
  const logout = token => post('/auth/logout', { token });
  async function userSession(user) {
    const result = await login(user);
    assert.equal(result.status, 200);
    return result.body.token;
  }
  const readSession = token => db.authSession.findUniqueOrThrow({ where: { token_digest: digest(token) } });
  const readUser = user => db.userAccount.findUniqueOrThrow({ where: { id: user.id } });

  const mobiles = new Set();
  async function fixture(extra = {}) {
    const id = randomUUID();
    const username = `blocking-${id}`;
    const email = `${username}@example.test`;
    let mobile;
    do mobile = '+98911' + randomInt(10_000_000).toString().padStart(7, '0');
    while (mobiles.has(mobile));
    mobiles.add(mobile);
    await db.userAccount.create({ data: {
      id, username_key: username, registered_email_key: email, mobile_key: mobile,
      mobile_verified_at: new Date(), password_hash: passwordHash, status: 'active', ...extra,
    } });
    users.push(id);
    if (extra.status === 'deleted') deleted.push(id);
    return { id, username, email, mobile };
  }

  await t.test('admin directory restricts access, bounds filtering and masks deleted identities', async () => {
    const adminToken = await adminSession();
    const active = await fixture();
    const deletedUser = await fixture({ status: 'deleted', deleted_at: new Date() });
    const ordinary = await userSession(active);
    const path = '/admin/users';
    const get = (target, token) => post(target, { method: 'GET', token });
    for (const token of [undefined, ordinary]) {
      assert.equal((await get(path, token)).status, 401);
      assert.equal((await get(path + '/' + active.id, token)).status, 401);
    }
    assert.equal((await get(path + '?status=anything', adminToken)).status, 400);
    assert.equal((await get(path + '?limit=101', adminToken)).status, 400);
    assert.equal((await get(path + '?email=' + active.email, adminToken)).status, 400);
    const page = await get(path + '?status=deleted&limit=1', adminToken);
    assert.equal(page.status, 200);
    assert.equal(page.body.items.length, 1);
    assert.deepEqual(page.body.items[0].identity, { label: 'حساب حذف‌شده' });
    if (page.body.nextCursor) {
      const next = await get(path + '?status=deleted&limit=1&after=' + page.body.nextCursor, adminToken);
      assert.equal(next.status, 200);
      assert.ok(next.body.items.every(item => item.id !== page.body.items[0].id));
    }
    const detail = await get(path + '/' + active.id, adminToken);
    assert.deepEqual(detail, { status: 200, body: {
      id: active.id, status: 'active', identity: { username: active.username }, blockedAt: null, deletedAt: null,
    } });
    const removed = await get(path + '/' + deletedUser.id, adminToken);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body.identity, { label: 'حساب حذف‌شده' });
    assert.ok(!JSON.stringify(removed.body).includes(deletedUser.username));
    assert.equal((await get(path + '/' + randomUUID(), adminToken)).status, 404);
  });

  await t.test('rejects unprivileged sessions and safely handles invalid, missing and deleted targets', async () => {
    const user = await fixture();
    const deletedUser = await fixture({ status: 'deleted', deleted_at: new Date() });
    const userToken = await userSession(user);
    // Client input cannot select the acting administrator.
    assert.deepEqual(await change('block', user.id, userToken, { adminId }), unauthorized);
    const expired = await adminSession();
    const revoked = await adminSession();
    const token = await adminSession();
    await db.authSession.update({ where: { token_digest: digest(expired) }, data: {
      created_at: new Date(Date.now() - 120_000), expires_at: new Date(Date.now() - 60_000),
    } });
    assert.deepEqual(await post('/admin/auth/logout', { token: revoked }), success);
    for (const action of ['block', 'unblock', 'delete']) {
      for (const invalid of [undefined, 'invalid', userToken, expired, revoked, randomBytes(32).toString('base64url')]) {
        assert.deepEqual(await change(action, user.id, invalid), unauthorized);
      }
      assert.equal((await change(action, 'invalid-id', token)).status, 400);
      assert.equal((await change(action, randomUUID(), token)).status, 404);
      assert.equal((await change(action, deletedUser.id, token)).status, 409);
    }
    assert.equal((await readUser(deletedUser)).status, 'deleted');
    assert.equal((await readUser(user)).status, 'active');
    assert.equal((await readSession(userToken)).revoked_at, null);

    const blockedAt = new Date(Date.now() - 60_000);
    const blocked = await fixture({ status: 'blocked', blocked_at: blockedAt });
    assert.deepEqual(await change('delete', blocked.id, token), success);
    deleted.push(blocked.id);
    assert.deepEqual((await readUser(blocked)).blocked_at, blockedAt);
  });

  await t.test('blocks exactly one account, preserves lockout and OTPs, and never revives sessions', async () => {
    const user = await fixture();
    const other = await fixture();
    const [first, second, otherToken, adminToken] = await Promise.all([
      userSession(user), userSession(user), userSession(other), adminSession(),
    ]);
    const deadline = new Date(Date.now() + 300_000);
    await db.userAccount.update({ where: { id: user.id }, data: { login_locked_until: deadline } });
    const challenge = await db.authChallenge.create({ data: {
      id: randomUUID(), account_id: user.id, purpose: 'login', mobile_key: user.mobile, code_digest: randomBytes(32),
      expires_at: new Date(Date.now() + 300_000), attempt_count: 0, resend_count: 0,
    } });
    assert.deepEqual(await change('block', user.id, adminToken), success);
    const blocked = await readUser(user);
    assert.equal(blocked.status, 'blocked');
    assert.ok(blocked.blocked_at instanceof Date);
    assert.deepEqual(await change('block', user.id, adminToken), success);
    assert.deepEqual((await readUser(user)).blocked_at, blocked.blocked_at);
    assert.deepEqual(await login(user), unauthorized);
    const revocations = await Promise.all([readSession(first), readSession(second)]);
    assert.ok(revocations.every(row => row.revoked_at));
    assert.equal((await readSession(otherToken)).revoked_at, null);
    assert.equal((await readUser(other)).status, 'active');

    assert.deepEqual(await change('unblock', user.id, adminToken), success);
    assert.deepEqual(await change('unblock', user.id, adminToken), success);
    const unblocked = await readUser(user);
    assert.equal(unblocked.status, 'active');
    assert.equal(unblocked.blocked_at, null);
    assert.deepEqual(unblocked.login_locked_until, deadline);
    assert.deepEqual(await db.authChallenge.findUniqueOrThrow({ where: { id: challenge.id } }), challenge);
    assert.deepEqual(await logout(first), unauthorized);
    assert.deepEqual(await logout(second), unauthorized);
    assert.deepEqual((await readSession(first)).revoked_at, revocations[0].revoked_at);
    assert.deepEqual((await readSession(second)).revoked_at, revocations[1].revoked_at);
    assert.deepEqual(await login(user), unauthorized);
    await db.userAccount.update({ where: { id: user.id }, data: { login_locked_until: new Date(0) } });
    assert.equal((await login(user)).status, 200);
    assert.deepEqual(await logout(otherToken), success);
  });

  await t.test('soft deletion preserves identifiers and dependent data while revoking only the target sessions', async () => {
    const user = await fixture();
    const other = await fixture();
    const [first, second, otherToken, adminToken] = await Promise.all([
      userSession(user), userSession(user), userSession(other), adminSession(),
    ]);
    const profile = await db.userProfile.create({ data: { account_id: user.id, first_name: 'Retained name' } });
    const before = await readUser(user);

    // These future domains have no production tables yet. A test-owned schema
    // models their real PostgreSQL foreign-key relationship to the account.
    const schemaName = 'retention_fixture_' + randomBytes(8).toString('hex');
    const schema = Prisma.raw(schemaName);
    const history = Prisma.raw(`${schemaName}.account_history`);
    await db.$executeRaw`CREATE SCHEMA ${schema}`;
    try {
      await db.$executeRaw`CREATE TABLE ${history} (
        kind text PRIMARY KEY, account_id uuid NOT NULL REFERENCES public."UserAccount"(id) ON DELETE CASCADE
      )`;
      const kinds = ['payment', 'order', 'subscription', 'financial', 'comment', 'rating', 'favorite', 'support'];
      for (const kind of kinds) {
        await db.$executeRaw`INSERT INTO ${history} (kind, account_id) VALUES (${kind}, ${user.id}::uuid)`;
      }

      assert.deepEqual(await change('delete', user.id, adminToken), success);
      const retained = await readUser(user);
      assert.equal(retained.status, 'deleted');
      assert.ok(retained.deleted_at instanceof Date);
      deleted.push(user.id);
      assert.deepEqual(retained, { ...before, status: 'deleted', deleted_at: retained.deleted_at });
      assert.deepEqual(await db.userProfile.findUniqueOrThrow({ where: { account_id: user.id } }), profile);
      assert.deepEqual(await db.$queryRaw`SELECT kind, account_id FROM ${history} ORDER BY kind`,
        kinds.sort().map(kind => ({ kind, account_id: user.id })));
      for (const token of [first, second]) {
        assert.ok((await readSession(token)).revoked_at);
        assert.deepEqual(await logout(token), unauthorized);
      }
      assert.equal((await readSession(otherToken)).revoked_at, null);
      assert.equal((await readUser(other)).status, 'active');
      assert.deepEqual(await login(user), unauthorized);
      assert.equal((await change('unblock', user.id, adminToken)).status, 409);
      assert.equal((await change('delete', user.id, adminToken)).status, 409);
      assert.deepEqual((await readUser(user)).deleted_at, retained.deleted_at);

      for (const field of ['username_key', 'mobile_key', 'registered_email_key']) {
        await assert.rejects(db.userAccount.update({
          where: { id: other.id }, data: { [field]: before[field] },
        }), { code: 'P2002' });
      }
      assert.deepEqual(await logout(otherToken), success);
    } finally {
      await db.$executeRaw`DROP TABLE IF EXISTS ${history}`;
      await db.$executeRaw`DROP SCHEMA ${schema}`;
    }
  });

  async function waitForBlockedBy(pid) {
    const deadline = performance.now() + 2500;
    while (performance.now() < deadline) {
      const [waiting] = await db.$queryRaw`
        SELECT pid AS blocked FROM pg_stat_activity
        WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))
      `;
      if (waiting) return waiting.blocked;
      await delay(10);
    }
    assert.fail('Expected a transaction to wait for the held PostgreSQL row lock');
  }

  for (const action of ['block', 'delete']) {
    await t.test(`a login queued behind a ${action} cannot issue a session`, async () => {
      const user = await fixture();
      const token = await adminSession();
      const row = await readSession(token);
      let blocking;
      let loggingIn;
      try {
        await db.$transaction(async tx => {
          const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
          await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id = ${row.id}::uuid FOR UPDATE`;
          blocking = change(action, user.id, token);
          blocking.catch(() => {});
          const operationPid = await waitForBlockedBy(pid);
          loggingIn = login(user);
          loggingIn.catch(() => {});
          await waitForBlockedBy(operationPid);
        }, { isolationLevel: 'ReadCommitted', timeout: 8000 });
        assert.deepEqual(await blocking, success);
        if (action === 'delete') deleted.push(user.id);
        assert.deepEqual(await loggingIn, unauthorized);
      } finally {
        await blocking?.catch(() => {});
        await loggingIn?.catch(() => {});
      }
      assert.equal(await db.authSession.count({ where: { user_id: user.id } }), 0);
    });

    await t.test(`a queued ${action} is rejected if the administrator logs out before it can run`, async () => {
      const user = await fixture();
      const token = await adminSession();
      let blocking;
      try {
        await db.$transaction(async tx => {
          const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
          await tx.$queryRaw`SELECT id FROM "UserAccount" WHERE id = ${user.id}::uuid FOR UPDATE`;
          blocking = change(action, user.id, token);
          blocking.catch(() => {});
          await waitForBlockedBy(pid);
          assert.deepEqual(await post('/admin/auth/logout', { token }), success);
        }, { isolationLevel: 'ReadCommitted' });
        assert.deepEqual(await blocking, unauthorized);
      } finally {
        await blocking?.catch(() => {});
      }
      assert.equal((await readUser(user)).status, 'active');
    });

    await t.test(`a PostgreSQL constraint failure during revocation rolls back ${action}`, async () => {
      const user = await fixture();
      const token = await userSession(user);
      const adminToken = await adminSession();
      const adminRow = await readSession(adminToken);
      const failing = db.$extends({ query: {
        authSession: { updateMany({ args, query }) {
          return query({ ...args, data: { ...args.data, user_id: randomUUID() } });
        } },
      } });
      await assert.rejects(action === 'delete'
        ? deleteUserAccount(failing, adminRow, user.id)
        : setUserBlocked(failing, adminRow, user.id, true), { code: 'P2003' });
      const account = await readUser(user);
      assert.equal(account.status, 'active');
      assert.equal(account.blocked_at, null);
      assert.equal(account.deleted_at, null);
      assert.equal((await readSession(token)).revoked_at, null);
      assert.deepEqual(await logout(token), success);
    });
  }
});
