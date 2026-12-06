import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../dist/app.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { hashPassword } from '../dist/password.js';
import { startHttpServer } from '../dist/server.js';
import { verifyEmailChange } from '../dist/user-auth/email-change.js';

const password = 'original-fixture-password';
const newPassword = 'updated-fixture-password';
const unauthorized = { status: 401, body: { error: 'Authentication failed.' } };
const accepted = { status: 202, body: { status: 'accepted' } };
const success = { status: 204, body: null };
const digest = value => createHash('sha256').update(value).digest();
const address = () => `${randomUUID()}@example.test`;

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

test('verified email change through HTTP and isolated PostgreSQL', { timeout: 35_000 }, async t => {
  const db = getDatabase(isolatedUrl());
  t.after(disconnectDatabase);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const messages = [];
  const recoveryMessages = [];
  const fail = new Set();
  const app = createApp(undefined, {
    async checkCaptcha() { return true; },
    async send(message) { recoveryMessages.push(message); },
  }, {
    verificationPage: new URL('https://cin.example.test/verify-email'),
    async send(message) {
      messages.push(message);
      if (fail.has(message.email)) throw new Error('fake sender error');
    },
  });
  const { server, shutdown } = await startHttpServer('127.0.0.1', 0, app, async () => {});
  const base = `http://127.0.0.1:${server.address().port}/auth`;
  const users = [];
  const deleted = [];
  let adminId;
  t.after(async () => {
    await shutdown();
    const cleanup = getDatabase(isolatedUrl());
    try {
      const ids = { in: users };
      await cleanup.authSession.deleteMany({ where: { user_id: ids } });
      await cleanup.loginAttempt.deleteMany({ where: { user_id: ids } });
      await cleanup.passwordResetToken.deleteMany({ where: { account_id: ids } });
      await cleanup.emailVerificationToken.deleteMany({ where: { account_id: ids } });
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
  const mobiles = new Set();
  async function fixture() {
    const id = randomUUID();
    const username = `email-change-${id}`;
    const email = address();
    let mobile;
    do mobile = '+98919' + randomInt(10_000_000).toString().padStart(7, '0');
    while (mobiles.has(mobile));
    mobiles.add(mobile);
    await db.userAccount.create({ data: {
      id, username_key: username, registered_email_key: email, mobile_key: mobile,
      mobile_verified_at: new Date(), password_hash: passwordHash, status: 'active',
    } });
    users.push(id);
    return { id, username, email };
  }
  async function setStatus(user, status) {
    await db.userAccount.update({ where: { id: user.id }, data: {
      status, ...(status === 'deleted' ? { deleted_at: new Date() } : { blocked_at: new Date() }),
    } });
    if (status === 'deleted') deleted.push(user.id);
  }

  async function post(path, body, session, inspectHeaders = () => {}) {
    const response = await fetch(base + path, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session}` } : {}) },
      body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    inspectHeaders(response.headers);
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  const login = (user, email = user.email, secret = password) => post('/login', { username: user.username, email, password: secret });
  async function userSession(user, secret = password) {
    const response = await login(user, user.email, secret);
    assert.equal(response.status, 200);
    return response.body.token;
  }
  const request = (session, email, currentPassword = password, headers) =>
    post('/email/change', { email, currentPassword }, session, headers);
  const verify = (session, token) => post('/email/change/verify', { token }, session);
  const getAccount = user => db.userAccount.findUniqueOrThrow({ where: { id: user.id } });
  const getRow = id => db.emailVerificationToken.findUniqueOrThrow({ where: { id } });
  const latestRow = user => db.emailVerificationToken.findFirstOrThrow({
    where: { account_id: user.id }, orderBy: { created_at: 'desc' },
  });
  const age = (row, seconds) => db.emailVerificationToken.update({
    where: { id: row.id }, data: { created_at: new Date(Date.now() - seconds * 1000) },
  });

  function deliveredToken(email) {
    const { verificationLink } = messages.findLast(message => message.email === email);
    const url = new URL(verificationLink);
    assert.equal(url.origin + url.pathname + url.search, 'https://cin.example.test/verify-email');
    const token = new URLSearchParams(url.hash.slice(1)).get('token');
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    return token;
  }
  async function issue(user, session, email = address()) {
    assert.deepEqual(await request(session, email), accepted);
    return { row: await latestRow(user), token: deliveredToken(email), email };
  }
  async function recover(email) {
    const previous = recoveryMessages.filter(message => message.email === email).length;
    assert.equal((await post('/password-recovery', { identifierType: 'email', identifier: email, captcha: 'fixture' })).status, 202);
    return previous;
  }
  async function recoveryToken(email, previous) {
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline) {
      const matching = recoveryMessages.filter(message => message.email === email);
      if (matching.length > previous) return matching.at(-1).token;
      await delay(10);
    }
    assert.fail('Expected fake recovery delivery did not arrive');
  }
  const reset = (token, secret = newPassword) =>
    post('/password-recovery/reset', { token, password: secret, passwordConfirmation: secret });

  await t.test('verifying changes the login and recovery address atomically, and preserves other accounts', async () => {
    const user = await fixture();
    const other = await fixture();
    const [session, otherSession] = [await userSession(user), await userSession(other)];
    const unrelated = await issue(other, otherSession);
    const email = address();
    assert.deepEqual(await request(session, email.toUpperCase()), accepted);
    const token = deliveredToken(email);
    const row = await latestRow(user);
    assert.equal(row.expires_at - row.created_at, 1_800_000);
    assert.equal(row.token_digest.length, 32);
    assert.equal(Buffer.from(row.token_digest).includes(Buffer.from(token)), false);
    assert.equal((await getAccount(user)).registered_email_key, user.email);
    assert.equal((await getAccount(user)).pending_email_key, email);
    assert.equal((await login(user)).status, 200);
    assert.deepEqual(await login(user, email), unauthorized);
    const before = await recoveryToken(user.email, await recover(user.email));
    assert.deepEqual(await verify(otherSession, token), unauthorized);
    assert.deepEqual(await verify(session, randomBytes(32).toString('base64url')), unauthorized);
    assert.deepEqual(await verify(session, token), success);
    const changed = await getAccount(user);
    assert.equal(changed.registered_email_key, email);
    assert.equal(changed.verified_email_key, email);
    assert.equal(changed.pending_email_key, null);
    assert.ok((await getRow(row.id)).consumed_at);
    assert.deepEqual(await verify(session, token), unauthorized);
    assert.deepEqual(await login(user), unauthorized);
    assert.equal((await login(user, email)).status, 200);
    assert.equal((await reset(before)).status, 400);
    const count = await db.passwordResetToken.count({ where: { account_id: user.id } });
    await recover(user.email);
    assert.equal(await db.passwordResetToken.count({ where: { account_id: user.id } }), count);
    await db.passwordResetToken.updateMany({ where: { account_id: user.id }, data: { created_at: new Date(Date.now() - 61_000) } });
    assert.ok(await recoveryToken(email, await recover(email)));
    assert.equal((await getAccount(other)).registered_email_key, other.email);
    assert.equal((await getRow(unrelated.row.id)).revoked_at, null);
  });

  await t.test('requires the current password and rejects invalid or ineligible sessions on both routes', async () => {
    const user = await fixture();
    const session = await userSession(user);
    const email = address();
    assert.equal((await request(session, 'invalid')).status, 400);
    assert.equal((await post('/email/change', { email }, session)).status, 400);
    assert.equal((await post('/email/change?accountId=other', { email, currentPassword: password }, session)).status, 400);
    assert.deepEqual(await request(session, email, 'wrong-password'), unauthorized);
    assert.equal((await verify(session, 'malformed')).status, 400);

    const admin = await db.adminAccount.create({ data: { id: randomUUID(), username_key: 'email-test-admin', password_hash: passwordHash } });
    adminId = admin.id;
    const adminToken = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: {
      id: randomUUID(), admin_id: adminId, domain: 'admin', token_digest: digest(adminToken),
      created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
    } });
    const expired = await userSession(user);
    const revoked = await userSession(user);
    await db.authSession.update({ where: { token_digest: digest(expired) }, data: {
      created_at: new Date(Date.now() - 120_000), expires_at: new Date(Date.now() - 60_000),
    } });
    await db.authSession.update({ where: { token_digest: digest(revoked) }, data: { revoked_at: new Date() } });
    const invalid = [undefined, adminToken, expired, revoked];
    for (const status of ['blocked', 'deleted']) {
      const owner = await fixture();
      invalid.push(await userSession(owner));
      await setStatus(owner, status);
    }
    for (const token of invalid) {
      assert.deepEqual(await request(token, email), unauthorized);
      assert.deepEqual(await verify(token, randomBytes(32).toString('base64url')), unauthorized);
    }
    assert.equal(messages.some(message => message.email === email), false);
  });

  await t.test('limits concurrent sends and rejects superseded, expired and failed-delivery links', async () => {
    const user = await fixture();
    const session = await userSession(user);
    const firstAddress = address();
    const requests = await Promise.all([request(session, firstAddress), request(session, firstAddress)]);
    assert.deepEqual(requests.map(result => result.status).sort(), [202, 429]);
    const first = await latestRow(user);
    assert.equal((await request(session, address(), password, headers => {
      assert.ok(Number(headers.get('retry-after')) > 0 && Number(headers.get('retry-after')) <= 60);
    })).status, 429);
    await age(first, 130);
    const second = await issue(user, session);
    assert.ok((await getRow(first.id)).revoked_at);
    assert.deepEqual(await verify(session, deliveredToken(firstAddress)), unauthorized);
    await age(second.row, 65);
    const third = await issue(user, session);
    await db.emailVerificationToken.update({ where: { id: third.row.id }, data: { expires_at: new Date(0) } });
    assert.deepEqual(await verify(session, third.token), unauthorized);
    await age(third.row, 62);
    assert.equal((await request(session, address())).status, 429);
    await age(first, 901);

    const destination = address();
    fail.add(destination);
    assert.deepEqual(await request(session, destination), {
      status: 503, body: { error: 'Email change is temporarily unavailable.' },
    });
    const failed = await latestRow(user);
    assert.ok(failed.revoked_at);
    assert.deepEqual(await verify(session, deliveredToken(destination)), unauthorized);
    assert.equal((await request(session, destination)).status, 429);
    assert.equal((await getAccount(user)).registered_email_key, user.email);
  });

  await t.test('a pending address remains unreserved and the unique index picks one concurrent winner', async () => {
    const left = await fixture();
    const right = await fixture();
    const deletedOwner = await fixture();
    await setStatus(deletedOwner, 'deleted');
    const [leftSession, rightSession] = [await userSession(left), await userSession(right)];
    const reserved = await issue(left, leftSession, deletedOwner.email);
    assert.deepEqual(await verify(leftSession, reserved.token), unauthorized);
    assert.equal((await getRow(reserved.row.id)).consumed_at, null);
    await age(reserved.row, 65);
    const email = address();
    const a = await issue(left, leftSession, email);
    const b = await issue(right, rightSession, email);
    const results = await Promise.all([verify(leftSession, a.token), verify(rightSession, b.token)]);
    assert.deepEqual(results.map(result => result.status).sort(), [204, 401]);
    const [winner, loser, lost] = results[0].status === 204 ? [left, right, b] : [right, left, a];
    assert.equal((await getAccount(winner)).registered_email_key, email);
    assert.equal((await getAccount(loser)).registered_email_key, loser.email);
    assert.equal((await getRow(lost.row.id)).consumed_at, null);
  });

  await t.test('checks the password hash again after waiting for the account lock', async () => {
    const user = await fixture();
    const session = await userSession(user);
    const email = address();
    const replacement = await hashPassword(newPassword);
    let pending;
    try {
      await db.$transaction(async tx => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        await tx.userAccount.update({ where: { id: user.id }, data: { password_hash: replacement } });
        pending = request(session, email);
        pending.catch(() => {});
        const deadline = performance.now() + 3000;
        while (performance.now() < deadline) {
          const [{ waiting }] = await db.$queryRaw`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))) AS waiting
          `;
          if (waiting) return;
          await delay(15);
        }
        assert.fail('Email change did not wait for the account lock');
      }, { isolationLevel: 'ReadCommitted' });
      assert.deepEqual(await pending, unauthorized);
    } finally {
      await pending?.catch(() => {});
    }
    assert.equal(await db.emailVerificationToken.count({ where: { account_id: user.id } }), 0);
  });

  await t.test('password change and recovery prevent later use of old email-change links', async () => {
    const user = await fixture();
    const session = await userSession(user);
    const link = await issue(user, session);
    assert.deepEqual(await post('/password/change', { currentPassword: password, newPassword }, session), success);
    assert.deepEqual(await verify(await userSession(user, newPassword), link.token), unauthorized);

    const other = await fixture();
    const otherSession = await userSession(other);
    const otherLink = await issue(other, otherSession);
    const recovery = await recoveryToken(other.email, await recover(other.email));
    const [verified, recovered] = await Promise.all([verify(otherSession, otherLink.token), reset(recovery)]);
    assert.ok((verified.status === 204 && recovered.status === 400) || (verified.status === 401 && recovered.status === 204));
    if (recovered.status === 204) {
      const fresh = await userSession(other, newPassword);
      assert.deepEqual(await verify(fresh, otherLink.token), unauthorized);
    }
  });

  await t.test('real PostgreSQL FK failure rolls back email activation and token consumption', async () => {
    const user = await fixture();
    const token = await userSession(user);
    const change = await issue(user, token);
    const session = await db.authSession.findUniqueOrThrow({ where: { token_digest: digest(token) } });
    const failing = db.$extends({ query: {
      emailVerificationToken: { update({ args, query }) {
        return query({ ...args, data: { ...args.data, account_id: randomUUID() } });
      } },
    } });
    await assert.rejects(verifyEmailChange(failing, session, change.token), { code: 'P2003' });
    assert.equal((await getRow(change.row.id)).consumed_at, null);
    assert.equal((await getAccount(user)).registered_email_key, user.email);
    assert.equal((await getAccount(user)).pending_email_key, change.email);
    const concurrent = await Promise.all([verify(token, change.token), verify(token, change.token)]);
    assert.deepEqual(concurrent.map(result => result.status).sort(), [204, 401]);
  });
});
