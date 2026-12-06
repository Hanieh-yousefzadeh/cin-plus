import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../dist/app.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { hashPassword } from '../dist/password.js';
import { startHttpServer } from '../dist/server.js';
import { verifyMobileChange } from '../dist/user-auth/mobile-change.js';

const unauthorized = { status: 401, body: { error: 'Authentication failed.' } };
const changed = { status: 204, body: null };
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

test('mobile number change on isolated PostgreSQL', { timeout: 35_000 }, async t => {
  const db = getDatabase(isolatedUrl());
  t.after(disconnectDatabase);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const otpKey = randomBytes(32);
  const sent = [];
  const failingNumbers = new Set();
  const app = createApp({ otpKey, sender: { async send({ mobile, code }) {
    sent.push({ mobile, code });
    if (failingNumbers.has(mobile)) throw new Error('fake delivery failure');
  } } });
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
      await cleanup.authChallenge.deleteMany({ where: { account_id: ids } });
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

  const password = 'fixture-password';
  const passwordHash = await hashPassword(password);
  const numbers = new Set();
  function nextMobile() {
    let number;
    do number = '+98918' + randomInt(10_000_000).toString().padStart(7, '0');
    while (numbers.has(number));
    numbers.add(number);
    return number;
  }
  async function fixture() {
    const id = randomUUID();
    const username = `mobile-change-${id}`;
    const email = `${username}@example.test`;
    const mobile = nextMobile();
    const row = await db.userAccount.create({ data: {
      id, username_key: username, registered_email_key: email, mobile_key: mobile,
      mobile_verified_at: new Date(Date.now() - 60_000), password_hash: passwordHash, status: 'active',
    } });
    users.push(id);
    return { id, username, email, mobile, verifiedAt: row.mobile_verified_at };
  }

  async function post(path, body, token, checkHeaders = () => {}) {
    const response = await fetch(base + path, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    checkHeaders(response.headers);
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  async function login(user) {
    const result = await post('/login', { username: user.username, email: user.email, password });
    assert.equal(result.status, 200);
    return result.body.token;
  }
  const start = (token, mobile, checkHeaders) => post('/mobile/change', { mobile }, token, checkHeaders);
  const verify = (token, challengeId, code) => post('/mobile/change/verify', { challengeId, code }, token);
  const account = user => db.userAccount.findUniqueOrThrow({ where: { id: user.id } });
  const load = id => db.authChallenge.findUniqueOrThrow({ where: { id } });
  const latest = mobile => sent.findLast(item => item.mobile === mobile)?.code;
  const age = (id, seconds) => db.authChallenge.update({
    where: { id }, data: { last_sent_at: new Date(Date.now() - seconds * 1000) },
  });
  async function issue(token, mobile) {
    const result = await start(token, mobile);
    assert.equal(result.status, 202);
    return { id: result.body.challengeId, code: latest(mobile) };
  }
  async function setStatus(user, status) {
    await db.userAccount.update({ where: { id: user.id }, data: {
      status, ...(status === 'deleted' ? { deleted_at: new Date() } : { blocked_at: new Date() }),
    } });
    if (status === 'deleted') deleted.push(user.id);
  }

  await t.test('applies only a verified replacement and preserves existing sessions and other auth flows', async () => {
    const owner = await fixture();
    const other = await fixture();
    const [token, secondToken, otherToken] = [await login(owner), await login(owner), await login(other)];
    await post('/login/otp', { username: owner.username, email: owner.email });
    const previousOtp = await db.authChallenge.findFirstOrThrow({ where: { account_id: owner.id, purpose: 'login' } });
    const deadline = performance.now() + 3000;
    while (!latest(owner.mobile) && performance.now() < deadline) await delay(10);
    assert.ok(latest(owner.mobile));

    const targetMobile = nextMobile();
    const update = await issue(token, targetMobile);
    const pending = await load(update.id);
    assert.equal(pending.expires_at - pending.last_sent_at, 300_000);
    assert.equal((await account(owner)).mobile_key, owner.mobile);
    assert.deepEqual((await account(owner)).mobile_verified_at, owner.verifiedAt);
    assert.deepEqual(await verify(otherToken, update.id, update.code), unauthorized);
    assert.deepEqual(await verify(token, previousOtp.id, latest(owner.mobile)), unauthorized);
    assert.deepEqual(await verify(token, update.id, update.code === '000000' ? '111111' : '000000'), unauthorized);
    assert.equal((await load(update.id)).attempt_count, 1);

    const results = await Promise.all([verify(token, update.id, update.code), verify(secondToken, update.id, update.code)]);
    assert.deepEqual(results.map(result => result.status).sort(), [204, 401]);
    assert.deepEqual(await verify(token, update.id, update.code), unauthorized);
    const active = await account(owner);
    assert.equal(active.mobile_key, targetMobile);
    assert.deepEqual(active.mobile_verified_at, (await load(update.id)).consumed_at);
    assert.ok(active.mobile_verified_at > owner.verifiedAt);
    assert.equal((await account(other)).mobile_key, other.mobile);
    assert.deepEqual(await load(previousOtp.id), previousOtp);
    assert.equal(await db.authSession.count({
      where: { user_id: { in: [owner.id, other.id] }, revoked_at: null },
    }), 3);
    assert.ok(await login(owner));
  });

  await t.test('both endpoints reject invalid input and unusable or administrative sessions', async () => {
    const owner = await fixture();
    const token = await login(owner);
    const invalid = await start(token, 'invalid-mobile');
    assert.equal(invalid.status, 400);
    assert.equal((await post('/mobile/change?accountId=unused', { mobile: nextMobile() }, token)).status, 400);
    assert.equal((await post('/mobile/change', { mobile: nextMobile(), accountId: owner.id }, token)).status, 400);
    assert.equal((await verify(token, 'not-a-uuid', '012345')).status, 400);

    const admin = await db.adminAccount.create({ data: { id: randomUUID(), username_key: 'mobile-test-admin', password_hash: passwordHash } });
    adminId = admin.id;
    const adminToken = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: {
      id: randomUUID(), admin_id: adminId, domain: 'admin', token_digest: digest(adminToken),
      created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
    } });
    const revoked = await login(owner);
    const expired = await login(owner);
    await db.authSession.update({ where: { token_digest: digest(revoked) }, data: { revoked_at: new Date() } });
    await db.authSession.update({ where: { token_digest: digest(expired) }, data: {
      created_at: new Date(Date.now() - 120_000), expires_at: new Date(Date.now() - 60_000),
    } });
    const rejected = [undefined, adminToken, revoked, expired];
    for (const status of ['blocked', 'deleted']) {
      const user = await fixture();
      rejected.push(await login(user));
      await setStatus(user, status);
    }
    for (const unusable of rejected) {
      assert.deepEqual(await start(unusable, nextMobile()), unauthorized);
      assert.deepEqual(await verify(unusable, randomUUID(), '012345'), unauthorized);
    }
  });

  await t.test('serializes sends, enforces the rolling window and rejects superseded, expired and exhausted codes', async () => {
    const owner = await fixture();
    const token = await login(owner);
    const destination = nextMobile();
    const simultaneous = await Promise.all([start(token, destination), start(token, destination)]);
    assert.deepEqual(simultaneous.map(result => result.status).sort(), [202, 429]);
    const first = simultaneous.find(result => result.status === 202).body.challengeId;
    const firstCode = latest(destination);
    const anotherDestination = nextMobile();
    assert.equal((await start(token, anotherDestination, headers => {
      assert.ok(Number(headers.get('retry-after')) > 0 && Number(headers.get('retry-after')) <= 60);
    })).status, 429);

    await age(first, 130);
    const second = await issue(token, anotherDestination);
    assert.ok((await load(first)).revoked_at);
    assert.deepEqual(await verify(token, first, firstCode), unauthorized);
    await age(second.id, 65);
    const third = await issue(token, anotherDestination);
    await age(third.id, 62);
    assert.equal((await start(token, destination)).status, 429);
    await age(first, 901);
    const fresh = await issue(token, destination);

    const wrong = fresh.code === '000000' ? '111111' : '000000';
    const outcomes = await Promise.all(Array.from({ length: 7 }, () => verify(token, fresh.id, wrong)));
    assert.ok(outcomes.every(result => result.status === 401));
    assert.equal((await load(fresh.id)).attempt_count, 5);
    assert.deepEqual(await verify(token, fresh.id, fresh.code), unauthorized);

    const other = await fixture();
    const otherToken = await login(other);
    const expired = await issue(otherToken, nextMobile());
    await db.authChallenge.update({ where: { id: expired.id }, data: { expires_at: new Date(0) } });
    assert.deepEqual(await verify(otherToken, expired.id, expired.code), unauthorized);
  });

  await t.test('provider failure revokes the challenge but still counts toward cooldown', async () => {
    const owner = await fixture();
    const token = await login(owner);
    const destination = nextMobile();
    failingNumbers.add(destination);
    const result = await start(token, destination);
    assert.deepEqual(result, { status: 503, body: { error: 'Mobile change is temporarily unavailable.' } });
    const failed = await db.authChallenge.findFirstOrThrow({ where: { account_id: owner.id, purpose: 'mobile_change' } });
    assert.ok(failed.revoked_at);
    assert.equal((await start(token, destination)).status, 429);
    assert.deepEqual(await verify(token, failed.id, latest(destination)), unauthorized);
    assert.equal((await account(owner)).mobile_key, owner.mobile);
    failingNumbers.delete(destination);
  });

  await t.test('rejects reserved numbers and atomically settles competing claims', async () => {
    const deletedOwner = await fixture();
    await setStatus(deletedOwner, 'deleted');
    const left = await fixture();
    const right = await fixture();
    const [leftToken, rightToken] = [await login(left), await login(right)];
    const duplicate = await issue(leftToken, deletedOwner.mobile);
    assert.deepEqual(await verify(leftToken, duplicate.id, duplicate.code), unauthorized);
    assert.equal((await load(duplicate.id)).consumed_at, null);
    assert.equal((await account(left)).mobile_key, left.mobile);
    await age(duplicate.id, 65);

    const destination = nextMobile();
    const first = await issue(leftToken, destination);
    assert.equal((await start(rightToken, destination)).status, 429);
    await age(first.id, 65);
    const second = await issue(rightToken, destination);
    const results = await Promise.all([verify(leftToken, first.id, first.code), verify(rightToken, second.id, second.code)]);
    assert.deepEqual(results.map(result => result.status).sort(), [204, 401]);
    const [winner, loser, losingChallenge] = results[0].status === 204 ? [left, right, second] : [right, left, first];
    assert.equal((await account(winner)).mobile_key, destination);
    assert.equal((await account(loser)).mobile_key, loser.mobile);
    assert.deepEqual((await account(loser)).mobile_verified_at, loser.verifiedAt);
    assert.equal((await load(losingChallenge.id)).consumed_at, null);
  });

  await t.test('database CHECK failure rolls back challenge consumption and the account update', async () => {
    const owner = await fixture();
    const token = await login(owner);
    const change = await issue(token, nextMobile());
    const session = await db.authSession.findUniqueOrThrow({ where: { token_digest: digest(token) } });
    const failingDb = db.$extends({ query: {
      userAccount: { update({ args, query }) {
        return query({ ...args, data: { ...args.data, status: 'invalid-fixture-status' } });
      } },
    } });
    const input = { challengeId: change.id, code: change.code };
    await assert.rejects(verifyMobileChange(failingDb, otpKey, session, input), /UserAccount_status_timestamps_check/);
    assert.equal((await load(change.id)).consumed_at, null);
    assert.equal((await account(owner)).mobile_key, owner.mobile);
    assert.deepEqual((await account(owner)).mobile_verified_at, owner.verifiedAt);
    assert.deepEqual(await verify(token, change.id, change.code), changed);
  });
});
