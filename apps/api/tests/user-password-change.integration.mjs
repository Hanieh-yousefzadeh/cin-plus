import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../dist/app.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { hashPassword } from '../dist/password.js';
import { startHttpServer } from '../dist/server.js';
import { changeUserPassword } from '../dist/user-auth/password-change.js';
import { revokeUserSession } from '../dist/user-auth/service.js';

const password = 'original-fixture-password';
const updated = 'updated-fixture-password';
const unauthorized = { status: 401, body: { error: 'Authentication failed.' } };
const invalid = { status: 400, body: { error: 'Invalid authentication request.' } };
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

test('authenticated password change on isolated PostgreSQL', { timeout: 35_000 }, async t => {
  const db = getDatabase(isolatedUrl());
  t.after(disconnectDatabase);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const app = createApp(undefined, { async checkCaptcha() { return true; }, async send() {} });
  const { server, shutdown } = await startHttpServer('127.0.0.1', 0, app, async () => {});
  t.after(shutdown);
  const base = `http://127.0.0.1:${server.address().port}/auth`;
  const users = [];
  const deleted = [];
  let adminId;
  let registrationId;
  t.after(async () => {
    const cleanup = getDatabase(isolatedUrl());
    try {
      const inUsers = { in: users };
      await cleanup.authSession.deleteMany({ where: { user_id: inUsers } });
      await cleanup.loginAttempt.deleteMany({ where: { user_id: inUsers } });
      await cleanup.authChallenge.deleteMany({ where: {
        OR: [{ account_id: inUsers }, ...(registrationId ? [{ registration_id: registrationId }] : [])],
      } });
      await cleanup.passwordResetToken.deleteMany({ where: { account_id: inUsers } });
      if (registrationId) await cleanup.registrationAttempt.delete({ where: { id: registrationId } });
      if (adminId) {
        await cleanup.authSession.deleteMany({ where: { admin_id: adminId } });
        await cleanup.adminAccount.delete({ where: { id: adminId } });
      }
      await cleanup.userAccount.deleteMany({ where: { id: { in: users.filter(id => !deleted.includes(id)) } } });
      if (deleted.length) {
        await cleanup.$transaction(async tx => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await tx.userAccount.deleteMany({ where: { id: { in: deleted } } });
        });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  const passwordHash = await hashPassword(password);
  async function fixture() {
    const id = randomUUID();
    const username = `password-change-${id}`;
    const email = `${username}@example.test`;
    const mobile = '+98917' + randomInt(10_000_000).toString().padStart(7, '0');
    await db.userAccount.create({ data: {
      id, username_key: username, registered_email_key: email, mobile_key: mobile,
      mobile_verified_at: new Date(), password_hash: passwordHash, status: 'active',
    } });
    users.push(id);
    return { id, username, email, mobile };
  }

  async function post(path, body, token) {
    const response = await fetch(base + path, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  const login = (user, secret = password) => post('/login', { username: user.username, email: user.email, password: secret });
  async function logInToken(user) {
    const response = await login(user);
    assert.equal(response.status, 200);
    return response.body.token;
  }
  const change = (token, newPassword = updated, currentPassword = password) =>
    post('/password/change', { currentPassword, newPassword }, token);
  const logout = token => post('/logout', {}, token);
  const session = token => db.authSession.findUniqueOrThrow({ where: { token_digest: digest(token) } });
  const account = user => db.userAccount.findUniqueOrThrow({ where: { id: user.id } });

  async function recovery(user) {
    const token = randomBytes(32).toString('base64url');
    const row = await db.passwordResetToken.create({ data: {
      id: randomUUID(), account_id: user.id, email_key: user.email, token_digest: digest(token),
      created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
    } });
    return { token, ...row };
  }
  const reset = (token, secret) =>
    post('/password-recovery/reset', { token, password: secret, passwordConfirmation: secret });
  const readRecovery = record => db.passwordResetToken.findUniqueOrThrow({ where: { id: record.id } });

  const challenge = (mobile, purpose, owner = {}, overrides = {}) => db.authChallenge.create({ data: {
    id: randomUUID(), mobile_key: mobile, purpose, ...owner, code_digest: randomBytes(32),
    expires_at: new Date(Date.now() + 300_000), last_sent_at: new Date(), attempt_count: 0, resend_count: 0,
    ...overrides,
  } });
  const readChallenge = record => db.authChallenge.findUniqueOrThrow({ where: { id: record.id } });

  await t.test('requires an eligible user session and correctly formed credentials', async () => {
    const user = await fixture();
    const token = await logInToken(user);
    assert.deepEqual(await change(undefined), unauthorized);
    assert.deepEqual(await change(token, updated, 'wrong-password'), unauthorized);
    assert.deepEqual(await change(token, ''), invalid);
    assert.deepEqual(await post('/password/change', '{"currentPassword":', token), invalid);
    assert.deepEqual(await post('/password/change', { currentPassword: password, newPassword: updated, accountId: user.id }, token), invalid);
    assert.deepEqual(await post('/password/change?account_id=ignored', { currentPassword: password, newPassword: updated }, token), invalid);

    const admin = await db.adminAccount.create({ data: {
      id: randomUUID(), username_key: `password-change-admin-${randomUUID()}`, password_hash: passwordHash,
    } });
    adminId = admin.id;
    const adminToken = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: {
      id: randomUUID(), admin_id: adminId, domain: 'admin', token_digest: digest(adminToken),
      created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
    } });
    assert.deepEqual(await change(adminToken), unauthorized);

    for (const data of [{ revoked_at: new Date() }, {
      created_at: new Date(Date.now() - 120_000), expires_at: new Date(Date.now() - 60_000),
    }]) {
      const invalidToken = await logInToken(user);
      await db.authSession.update({ where: { token_digest: digest(invalidToken) }, data });
      assert.deepEqual(await change(invalidToken), unauthorized);
    }

    for (const status of ['blocked', 'deleted']) {
      const owner = await fixture();
      const ownerToken = await logInToken(owner);
      await db.userAccount.update({ where: { id: owner.id }, data: {
        status, ...(status === 'deleted' ? { deleted_at: new Date() } : { blocked_at: new Date() }),
      } });
      if (status === 'deleted') deleted.push(owner.id);
      assert.deepEqual(await change(ownerToken), unauthorized);
      assert.equal((await account(owner)).password_hash, passwordHash);
    }
    assert.equal((await account(user)).password_hash, passwordHash);
    assert.equal((await session(token)).revoked_at, null);
    assert.equal((await session(adminToken)).revoked_at, null);
  });

  await t.test('replaces the password, revokes all own sessions and only own pending recovery and login OTP', async () => {
    const owner = await fixture();
    const other = await fixture();
    const tokens = [await logInToken(owner), await logInToken(owner)];
    const otherToken = await logInToken(other);
    const ownRecovery = await recovery(owner);
    const otherRecovery = await recovery(other);
    const ownLoginOtp = await challenge(owner.mobile, 'login', { account_id: owner.id });
    const expiredOtp = await challenge(owner.mobile, 'login', { account_id: owner.id },
      { last_sent_at: new Date(Date.now() - 120_000), expires_at: new Date(Date.now() - 60_000) });
    const consumedOtp = await challenge(owner.mobile, 'login', { account_id: owner.id }, { consumed_at: new Date() });
    const otherLoginOtp = await challenge(other.mobile, 'login', { account_id: other.id });
    const ownMobileChange = await challenge(owner.mobile, 'mobile_change', { account_id: owner.id });
    const registration = await db.registrationAttempt.create({ data: {
      id: randomUUID(), username_key: `registration-${randomUUID()}`, mobile_key: owner.mobile,
      pending_email_key: 'pending@example.test', password_hash: passwordHash, expires_at: new Date(Date.now() + 300_000),
    } });
    registrationId = registration.id;
    const registrationOtp = await challenge(owner.mobile, 'registration', { registration_id: registrationId });

    assert.deepEqual(await change(tokens[0]), success);
    for (const token of tokens) {
      assert.ok((await session(token)).revoked_at);
      assert.deepEqual(await logout(token), unauthorized);
    }
    assert.equal((await session(otherToken)).revoked_at, null);
    assert.equal((await post('/password/change', {}, otherToken)).status, 400);
    assert.deepEqual(await login(owner), unauthorized);
    assert.equal((await login(owner, updated)).status, 200);
    assert.match((await account(owner)).password_hash, /^\$argon2id\$/);
    assert.ok((await readRecovery(ownRecovery)).revoked_at);
    assert.equal((await reset(ownRecovery.token, 'unused-recovery-password')).status, 400);
    assert.equal((await readRecovery(otherRecovery)).revoked_at, null);
    assert.ok((await readChallenge(ownLoginOtp)).revoked_at);
    for (const untouched of [otherLoginOtp, ownMobileChange, registrationOtp, expiredOtp, consumedOtp]) {
      assert.equal((await readChallenge(untouched)).revoked_at, null);
    }
  });

  await t.test('concurrent changes serialize and only the winning password can authenticate', async () => {
    const user = await fixture();
    const tokens = [await logInToken(user), await logInToken(user)];
    const candidates = ['first-concurrent-password', 'second-concurrent-password'];
    const results = await Promise.all(tokens.map((token, index) => change(token, candidates[index])));
    assert.deepEqual(results.map(result => result.status).sort(), [204, 401]);
    assert.deepEqual(await login(user), unauthorized);
    for (const [index, candidate] of candidates.entries()) {
      assert.equal((await login(user, candidate)).status, results[index].status === 204 ? 200 : 401);
      assert.ok((await session(tokens[index])).revoked_at);
    }
  });

  await t.test('password recovery and authenticated change cannot both succeed on the old state', async () => {
    const user = await fixture();
    const token = await logInToken(user);
    const pending = await recovery(user);
    const recoveryPassword = 'recovery-race-password';
    const [changed, recovered] = await Promise.all([change(token), reset(pending.token, recoveryPassword)]);
    assert.ok(
      (changed.status === 204 && recovered.status === 400) || (changed.status === 401 && recovered.status === 204),
      JSON.stringify({ changed, recovered }),
    );
    const [winner, loser] = changed.status === 204 ? [updated, recoveryPassword] : [recoveryPassword, updated];
    assert.deepEqual(await login(user), unauthorized);
    assert.deepEqual(await login(user, loser), unauthorized);
    assert.equal((await login(user, winner)).status, 200);
    assert.deepEqual(await logout(token), unauthorized);
  });

  await t.test('a concurrent logout that commits first prevents the password change', async () => {
    const user = await fixture();
    const token = await logInToken(user);
    const currentSession = await session(token);
    let request;
    try {
      await db.$transaction(async tx => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        assert.equal(await revokeUserSession(tx, currentSession), true);
        request = change(token);
        request.catch(() => {});
        const deadline = performance.now() + 3000;
        while (performance.now() < deadline) {
          const [{ waiting }] = await db.$queryRaw`
            SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))
            ) AS waiting
          `;
          if (waiting) return;
          await delay(15);
        }
        assert.fail('Password change did not wait for the session lock');
      }, { isolationLevel: 'ReadCommitted' });
      assert.deepEqual(await request, unauthorized);
    } finally {
      await request?.catch(() => {});
    }
    assert.equal((await account(user)).password_hash, passwordHash);
    assert.equal((await login(user)).status, 200);
  });

  await t.test('failure of the last database operation rolls back the password and every revocation', async () => {
    const user = await fixture();
    const first = await session(await logInToken(user));
    const second = await session(await logInToken(user));
    const pending = await recovery(user);
    const otp = await challenge(user.mobile, 'login', { account_id: user.id });
    const failingDb = db.$extends({ query: {
      authChallenge: {
        updateMany({ args, query }) {
          // Force a PostgreSQL CHECK violation on the final write, without changing the schema.
          return query({ ...args, data: { ...args.data, purpose: 'registration' } });
        },
      },
    } });
    await assert.rejects(changeUserPassword(failingDb, first, { currentPassword: password, newPassword: updated }),
      /AuthChallenge_owner_purpose_check/);
    assert.equal((await account(user)).password_hash, passwordHash);
    assert.equal((await readRecovery(pending)).revoked_at, null);
    assert.equal((await readChallenge(otp)).revoked_at, null);
    for (const row of [first, second]) {
      assert.equal((await db.authSession.findUniqueOrThrow({ where: { id: row.id } })).revoked_at, null);
    }
  });
});
