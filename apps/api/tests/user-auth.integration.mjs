import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { hashPassword } from '../dist/password.js';
import { startServer } from '../dist/server.js';

const generic = { error: 'Authentication failed.' };
const digest = token => createHash('sha256').update(token).digest();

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

test('ordinary user authentication through HTTP and isolated PostgreSQL', { timeout: 30_000 }, async t => {
  const value = isolatedUrl();
  const db = getDatabase(value);
  const userIds = [];
  const deletedIds = [];
  const unknownIds = [];
  let adminId;
  let shutdown;
  let verifiedTarget = false;
  t.after(async () => {
    try {
      if (verifiedTarget) {
        await db.authSession.deleteMany({ where: { OR: [{ user_id: { in: userIds } }, { admin_id: { in: adminId ? [adminId] : [] } }] } });
        await db.loginAttempt.deleteMany({ where: { OR: [
          { user_id: { in: userIds } }, { id: { in: unknownIds } }, { admin_id: { in: adminId ? [adminId] : [] } },
        ] } });
        await db.userAccount.deleteMany({ where: { id: { in: userIds }, deleted_at: null } });
        if (deletedIds.length) {
          // Bypass the reservation trigger only for these generated test fixtures.
          await db.$transaction(async tx => {
            await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
            await tx.userAccount.deleteMany({ where: { id: { in: deletedIds } } });
          });
        }
        if (adminId) await db.adminAccount.delete({ where: { id: adminId } });
      }
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  verifiedTarget = true;
  const api = await startServer('127.0.0.1', 0, value);
  shutdown = api.shutdown;
  const base = `http://127.0.0.1:${api.server.address().port}`;
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);

  async function fixture(status = 'active', emails = {}) {
    const id = randomUUID();
    const row = await db.userAccount.create({ data: {
      id, username_key: `user-${id}`, mobile_key: '+98913' + randomInt(10_000_000).toString().padStart(7, '0'),
      mobile_verified_at: new Date(), password_hash: passwordHash, status,
      blocked_at: status === 'blocked' ? new Date() : null,
      deleted_at: status === 'deleted' ? new Date() : null,
      ...emails,
    } });
    userIds.push(id);
    if (status === 'deleted') deletedIds.push(id);
    return row;
  }

  function post(path, options = {}) {
    return fetch(base + path, { method: 'POST', signal: AbortSignal.timeout(8000), ...options });
  }

  const login = (account, changes = {}) => post('/auth/login', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: account.username_key, mobile: account.mobile_key, password, ...changes }),
  });
  const logout = (token, path = '/auth/logout') => post(path, { headers: { Authorization: `Bearer ${token}` } });

  async function rejected(response) {
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), generic);
  }

  async function session(response, userId) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'token']);
    assert.match(body.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(body.token, 'base64url').length, 32);
    const row = await db.authSession.findUniqueOrThrow({ where: { token_digest: digest(body.token) } });
    assert.equal(row.user_id, userId);
    assert.equal(row.admin_id, null);
    assert.equal(row.domain, 'user');
    assert.equal(row.revoked_at, null);
    assert.equal(row.expires_at.toISOString(), body.expiresAt);
    assert.equal(row.expires_at - row.created_at, 3_600_000);
    return { token: body.token, row };
  }

  await t.test('login uses only the username and checks registered mobile, password and optional verified email', async () => {
    const user = await fixture('active', { verified_email_key: 'verified@example.test', pending_email_key: 'pending@example.test' });
    const another = await fixture('active', { verified_email_key: 'other@example.test' });
    await session(await login(user, { username: user.username_key.toUpperCase(), mobile: '0' + user.mobile_key.slice(3) }), user.id);
    await session(await login(user, { email: '' }), user.id);
    await session(await login(user, { email: '  VERIFIED@EXAMPLE.TEST  ' }), user.id);
    for (const invalid of [
      { password: 'wrong' }, { mobile: another.mobile_key }, { email: 'pending@example.test' }, { email: 'other@example.test' },
    ]) {
      await rejected(await login(user, invalid));
    }
    const before = await db.loginAttempt.findMany({ where: { domain: 'user', user_id: null }, select: { id: true } });
    for (const username of [`unknown-${randomUUID()}`, user.mobile_key, user.verified_email_key]) {
      await rejected(await login(user, { username }));
    }
    const unknown = await db.loginAttempt.findMany({
      where: { domain: 'user', user_id: null, id: { notIn: before.map(row => row.id) } },
    });
    unknownIds.push(...unknown.map(row => row.id));
    assert.equal(unknown.length, 3);
    assert.ok(unknown.every(row => row.admin_id === null && row.outcome === 'failure'));
    assert.equal(await db.authChallenge.count({ where: { account_id: user.id } }), 0);
  });

  await t.test('blocked and deleted accounts cannot log in or reuse a previously issued session', async () => {
    for (const status of ['blocked', 'deleted']) {
      const user = await fixture();
      const active = await session(await login(user), user.id);
      await db.userAccount.update({ where: { id: user.id }, data: {
        status, ...(status === 'blocked' ? { blocked_at: new Date() } : { deleted_at: new Date() }),
      } });
      if (status === 'deleted') deletedIds.push(user.id);
      await rejected(await login(user));
      await rejected(await logout(active.token));
      assert.equal(await db.authSession.count({ where: { user_id: user.id } }), 1);
    }
  });

  const account = id => db.userAccount.findUniqueOrThrow({ where: { id } });
  async function expireLock(id) {
    await db.$executeRaw`
      UPDATE "UserAccount" SET login_locked_until = (
        SELECT max(occurred_at) + interval '1 microsecond' FROM "LoginAttempt" WHERE user_id = ${id}::uuid
      ) WHERE id = ${id}::uuid
    `;
  }

  await t.test('fifth consecutive failure locks for 15 minutes; success resets the sequence', async () => {
    const user = await fixture();
    const bad = { password: 'wrong' };
    for (let i = 0; i < 4; i++) await rejected(await login(user, bad));
    await session(await login(user), user.id);
    for (let i = 0; i < 4; i++) {
      await rejected(await login(user, bad));
      assert.equal((await account(user.id)).login_locked_until, null);
    }
    await rejected(await login(user, bad));
    const deadline = (await account(user.id)).login_locked_until;
    const fifth = await db.loginAttempt.findFirstOrThrow({ where: { user_id: user.id }, orderBy: { occurred_at: 'desc' } });
    assert.equal(deadline - fifth.occurred_at, 900_000);
    await rejected(await login(user));
    await rejected(await login(user, bad));
    assert.deepEqual((await account(user.id)).login_locked_until, deadline);
    await expireLock(user.id);
    await rejected(await login(user, bad));
    assert.ok((await account(user.id)).login_locked_until < new Date());
    await session(await login(user), user.id);
    assert.equal((await account(user.id)).login_locked_until, null);
  });

  await t.test('simultaneous failures cannot bypass the threshold or extend a lock', async () => {
    const user = await fixture();
    const responses = await Promise.all(Array.from({ length: 8 }, () => login(user, { password: 'wrong' })));
    for (const response of responses) await rejected(response);
    const deadline = (await account(user.id)).login_locked_until;
    const events = await db.loginAttempt.findMany({ where: { user_id: user.id }, orderBy: { occurred_at: 'asc' } });
    assert.equal(events.length, 8);
    assert.ok(events.every(row => row.domain === 'user' && row.outcome === 'failure'));
    assert.equal(deadline - events[4].occurred_at, 900_000);
    await rejected(await login(user));
    assert.deepEqual((await account(user.id)).login_locked_until, deadline);
    assert.equal(await db.authSession.count({ where: { user_id: user.id } }), 0);
  });

  await t.test('expired, revoked and cross-domain tokens fail; logout affects only the current session', async () => {
    const user = await fixture();
    const current = await session(await login(user), user.id);
    const other = await session(await login(user), user.id);
    const expired = await session(await login(user), user.id);
    await db.authSession.update({ where: { id: expired.row.id }, data: { expires_at: new Date(0) } });
    await rejected(await logout(expired.token));
    await rejected(await logout(current.token, '/admin/auth/logout'));

    const id = randomUUID();
    await db.adminAccount.create({ data: { id, username_key: `admin-${id}`, password_hash: passwordHash } });
    adminId = id;
    const adminLogin = await post('/admin/auth/login', {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: `admin-${id}`, password }),
    });
    assert.equal(adminLogin.status, 200);
    const { token: adminToken } = await adminLogin.json();
    await rejected(await logout(adminToken));
    assert.equal((await logout(adminToken, '/admin/auth/logout')).status, 204);

    const loggedOut = await logout(current.token);
    assert.equal(loggedOut.status, 204);
    assert.equal(loggedOut.headers.get('cache-control'), 'no-store');
    assert.ok((await db.authSession.findUniqueOrThrow({ where: { id: current.row.id } })).revoked_at);
    await rejected(await logout(current.token));
    assert.equal((await db.authSession.findUniqueOrThrow({ where: { id: other.row.id } })).revoked_at, null);
    assert.equal((await logout(other.token)).status, 204);
  });

  await t.test('HTTP and OpenAPI document user credentials and separate Bearer scopes', async () => {
    const user = await fixture();
    assert.equal((await login(user, { username: undefined })).status, 400);
    const malformed = await post('/auth/login', { headers: { 'Content-Type': 'application/json' }, body: '{' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.headers.get('cache-control'), 'no-store');
    const document = await (await fetch(base + '/openapi.json')).json();
    assert.equal(document.components.securitySchemes.userBearer.scheme, 'bearer');
    assert.deepEqual(document.paths['/auth/logout'].post.security, [{ userBearer: [] }]);
    assert.deepEqual(document.paths['/admin/auth/logout'].post.security, [{ adminBearer: [] }]);
    assert.deepEqual(document.paths['/auth/login'].post.requestBody.content['application/json'].schema.required,
      ['username', 'mobile', 'password']);
  });
});
