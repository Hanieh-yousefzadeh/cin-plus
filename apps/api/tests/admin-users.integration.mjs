import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { setUserBlocked } from '../dist/admin-users/service.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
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

test('admin user blocking through HTTP and isolated PostgreSQL', { timeout: 35_000 }, async t => {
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

  async function post(path, { token, body } = {}) {
    const response = await fetch(base + path, {
      method: 'POST', signal: AbortSignal.timeout(8000),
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
  const change = (action, id, token, body) => post(`/admin/users/${id}/${action}`, { token, body });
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
    for (const action of ['block', 'unblock']) {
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

  await t.test('a login queued behind a block cannot issue a session', async () => {
    const user = await fixture();
    const token = await adminSession();
    const row = await readSession(token);
    let blocking;
    let loggingIn;
    try {
      await db.$transaction(async tx => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id = ${row.id}::uuid FOR UPDATE`;
        blocking = change('block', user.id, token);
        blocking.catch(() => {});
        const blockPid = await waitForBlockedBy(pid);
        loggingIn = login(user);
        loggingIn.catch(() => {});
        await waitForBlockedBy(blockPid);
      }, { isolationLevel: 'ReadCommitted', timeout: 8000 });
      assert.deepEqual(await blocking, success);
      assert.deepEqual(await loggingIn, unauthorized);
    } finally {
      await blocking?.catch(() => {});
      await loggingIn?.catch(() => {});
    }
    assert.equal(await db.authSession.count({ where: { user_id: user.id } }), 0);
  });

  await t.test('a queued block is rejected if the administrator logs out before it can run', async () => {
    const user = await fixture();
    const token = await adminSession();
    let blocking;
    try {
      await db.$transaction(async tx => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        await tx.$queryRaw`SELECT id FROM "UserAccount" WHERE id = ${user.id}::uuid FOR UPDATE`;
        blocking = change('block', user.id, token);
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

  await t.test('a PostgreSQL constraint failure during revocation rolls back the status change', async () => {
    const user = await fixture();
    const token = await userSession(user);
    const adminToken = await adminSession();
    const adminRow = await readSession(adminToken);
    const failing = db.$extends({ query: {
      authSession: { updateMany({ args, query }) {
        return query({ ...args, data: { ...args.data, user_id: randomUUID() } });
      } },
    } });
    await assert.rejects(setUserBlocked(failing, adminRow, user.id, true), { code: 'P2003' });
    const account = await readUser(user);
    assert.equal(account.status, 'active');
    assert.equal(account.blocked_at, null);
    assert.equal((await readSession(token)).revoked_at, null);
    assert.deepEqual(await logout(token), success);
  });
});
