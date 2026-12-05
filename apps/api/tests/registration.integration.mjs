import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { createApp } from '../dist/app.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { verifyPassword } from '../dist/password.js';
import { startHttpServer } from '../dist/server.js';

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

test('registration through HTTP and isolated PostgreSQL', { timeout: 30_000 }, async (t) => {
  const db = getDatabase(isolatedUrl());
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const mobiles = new Set();
  const usernames = new Set();
  const deletedIds = [];
  const sent = [];
  const fails = new Set();
  const sender = {
    async send({ mobile, code, signal }) {
      await setTimeout(25, undefined, { signal });
      sent.push({ mobile, code });
      if (fails.delete(mobile)) throw new Error('Internal fake provider details');
    },
  };
  const { server, shutdown } = await startHttpServer(
    '127.0.0.1', 0, createApp({ sender, otpKey: randomBytes(32) }), async () => {},
  );
  t.after(async () => {
    await shutdown();
    // Restrict all fixture removal to the exact, generated test identifiers.
    const fixtures = { mobile_key: { in: [...mobiles] }, username_key: { in: [...usernames] } };
    try {
      await db.authChallenge.deleteMany({ where: { purpose: 'registration', registration: { is: fixtures } } });
      await db.registrationAttempt.deleteMany({ where: fixtures });
      await db.userAccount.deleteMany({ where: { ...fixtures, deleted_at: null } });
      if (deletedIds.length) {
        await db.$transaction(async tx => {
          // The deleted-identifier trigger deliberately prevents deleting even
          // deleted test fixtures. Override it only inside this test transaction.
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await tx.userAccount.deleteMany({ where: { id: { in: deletedIds } } });
        });
      }
    } finally {
      await disconnectDatabase();
    }
  });
  const base = `http://127.0.0.1:${server.address().port}/auth/registration`;
  const unrelatedCode = code => code === '000000' ? '111111' : '000000';

  function fixture() {
    let mobile;
    do {
      mobile = '+98912' + randomInt(10_000_000).toString().padStart(7, '0');
    } while (mobiles.has(mobile));
    mobiles.add(mobile);
    const username = `viewer-${randomUUID()}`;
    usernames.add(username);
    const password = randomBytes(24).toString('base64url');
    return { username, mobile, email: username + '@example.test', password, passwordConfirmation: password };
  }
  async function post(path, body) {
    const response = await fetch(base + path, {
      method: 'POST', signal: AbortSignal.timeout(6000),
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json(), retryAfter: response.headers.get('retry-after') };
  }
  async function begin(input) {
    const result = await post('', input);
    assert.equal(result.status, 202);
    assert.deepEqual(Object.keys(result.data), ['registrationId']);
    return result.data.registrationId;
  }
  const resend = id => post(`/${id}/resend`);
  const verify = (id, code) => post(`/${id}/verify`, { code });
  const latestCode = mobile => sent.findLast(message => message.mobile === mobile).code;
  const challenge = id => db.authChallenge.findFirstOrThrow({
    where: { registration_id: id }, orderBy: { last_sent_at: 'desc' },
  });
  function ageSend(challengeId, seconds) {
    return db.$executeRaw`
      UPDATE "AuthChallenge" SET last_sent_at = clock_timestamp() - make_interval(secs => ${seconds}::double precision)
      WHERE id = ${challengeId}::uuid
    `;
  }

  await t.test('invalid input is rejected before storing or sending anything', async () => {
    const input = fixture();
    assert.equal((await post('', { ...input, passwordConfirmation: 'does not match' })).status, 400);
    assert.equal((await post('', { ...input, mobile: 'invalid' })).status, 400);
    assert.equal((await post('', { ...input, email: 'invalid' })).status, 400);
    assert.equal((await post('', { ...input, email: undefined })).status, 400);
    assert.equal(await db.registrationAttempt.count({ where: { username_key: input.username } }), 0);
    assert.equal(sent.some(message => message.mobile === input.mobile), false);
  });

  await t.test('correct code creates one verified account atomically with a registered, unverified email', async () => {
    const input = fixture();
    const id = await begin({ ...input, email: 'Person@Example.Test' });
    const attempt = await db.registrationAttempt.findUniqueOrThrow({ where: { id } });
    assert.deepEqual(Object.keys(attempt).sort(),
      ['completed_at', 'expires_at', 'id', 'mobile_key', 'password_hash', 'pending_email_key', 'username_key']);
    assert.ok(await verifyPassword(attempt.password_hash, input.password));
    assert.equal(await db.userAccount.count({ where: { mobile_key: input.mobile } }), 0);
    const otp = latestCode(input.mobile);
    const pending = await challenge(id);
    assert.equal(pending.expires_at - pending.last_sent_at, 300_000);
    assert.equal(pending.code_digest.length, 32);
    assert.equal(Buffer.from(pending.code_digest).includes(Buffer.from(otp)), false);
    const responses = await Promise.all([verify(id, otp), verify(id, otp)]);
    assert.deepEqual(responses.map(result => result.status).sort(), [201, 400]);
    const account = await db.userAccount.findUniqueOrThrow({ where: { mobile_key: input.mobile } });
    const completed = await db.registrationAttempt.findUniqueOrThrow({ where: { id } });
    const used = await challenge(id);
    assert.equal(account.status, 'active');
    assert.equal(account.verified_email_key, null);
    assert.equal(account.pending_email_key, null);
    assert.equal(account.registered_email_key, 'person@example.test');
    assert.equal(account.password_hash, attempt.password_hash);
    assert.deepEqual(account.mobile_verified_at, completed.completed_at);
    assert.deepEqual(used.consumed_at, completed.completed_at);
    assert.equal((await verify(id, otp)).status, 400);
    assert.equal((await resend(id)).status, 400);
  });

  await t.test('wrong and expired codes fail; concurrent guesses cannot exceed five attempts', async () => {
    const input = fixture();
    const id = await begin(input);
    const correct = latestCode(input.mobile);
    const wrong = unrelatedCode(correct);
    const attempts = await Promise.all(Array.from({ length: 8 }, () => verify(id, wrong)));
    assert.ok(attempts.every(result => result.status === 400));
    assert.equal((await challenge(id)).attempt_count, 5);
    assert.equal((await verify(id, correct)).status, 400);
    assert.equal(await db.userAccount.count({ where: { mobile_key: input.mobile } }), 0);

    const expiring = fixture();
    const expiredId = await begin(expiring);
    await db.authChallenge.update({
      where: { id: (await challenge(expiredId)).id }, data: { expires_at: new Date(0) },
    });
    assert.equal((await verify(expiredId, latestCode(expiring.mobile))).status, 400);
    assert.equal((await challenge(expiredId)).attempt_count, 0);
  });

  await t.test('cooldown and rolling send limit apply across resends and new attempts', async () => {
    const input = fixture();
    const starts = await Promise.all([post('', input), post('', input)]);
    assert.deepEqual(starts.map(result => result.status).sort(), [202, 429]);
    const id = starts.find(result => result.status === 202).data.registrationId;
    const oldCode = latestCode(input.mobile);
    const first = await challenge(id);
    const limited = await resend(id);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.retryAfter) > 0 && Number(limited.retryAfter) <= 60);
    await ageSend(first.id, 61);
    const resends = await Promise.all([resend(id), resend(id), post('', input)]);
    assert.deepEqual(resends.map(result => result.status).sort(), [202, 429, 429]);
    assert.ok((await db.authChallenge.findUniqueOrThrow({ where: { id: first.id } })).revoked_at);
    assert.equal((await verify(id, oldCode)).status, 400);
    const second = await challenge(id);
    await ageSend(first.id, 122);
    await ageSend(second.id, 61);
    assert.equal((await resend(id)).status, 202);
    await ageSend((await challenge(id)).id, 61);
    assert.equal((await post('', input)).status, 429);
    assert.equal((await resend(id)).status, 429);
    await ageSend(first.id, 901);
    assert.equal((await resend(id)).status, 202);
    assert.equal(sent.filter(message => message.mobile === input.mobile).length, 4);
  });

  await t.test('provider failure revokes the code and a safe retry respects cooldown', async () => {
    const input = fixture();
    fails.add(input.mobile);
    const failed = await post('', input);
    assert.equal(failed.status, 503);
    assert.deepEqual(Object.keys(failed.data).sort(), ['error', 'registrationId']);
    const id = failed.data.registrationId;
    const previous = await challenge(id);
    assert.ok(previous.revoked_at);
    assert.equal((await verify(id, latestCode(input.mobile))).status, 400);
    assert.equal((await resend(id)).status, 429);
    await ageSend(previous.id, 61);
    assert.equal((await resend(id)).status, 202);
    assert.equal((await verify(id, latestCode(input.mobile))).status, 201);
  });

  await t.test('resend and verification of the old code cannot both succeed', async () => {
    const input = fixture();
    const id = await begin(input);
    const code = latestCode(input.mobile);
    await ageSend((await challenge(id)).id, 61);
    const [verification, dispatch] = await Promise.all([verify(id, code), resend(id)]);
    if (verification.status === 201) {
      assert.equal(dispatch.status, 400);
      assert.equal(sent.filter(message => message.mobile === input.mobile).length, 1);
    } else {
      assert.equal(verification.status, 400);
      assert.equal(dispatch.status, 202);
      assert.equal((await verify(id, latestCode(input.mobile))).status, 201);
    }
    assert.equal(await db.userAccount.count({ where: { mobile_key: input.mobile } }), 1);
  });

  await t.test('duplicate active or deleted keys give the same conflict and roll back completion', async () => {
    const deleted = fixture();
    const active = fixture();
    for (const [input, status] of [[deleted, 'deleted'], [active, 'active']]) {
      const id = randomUUID();
      if (status === 'deleted') deletedIds.push(id);
      await db.userAccount.create({ data: {
        id, username_key: input.username, mobile_key: input.mobile, status, mobile_verified_at: new Date(),
        registered_email_key: input.email, password_hash: 'fixture', deleted_at: status === 'deleted' ? new Date() : null,
      } });
    }
    for (const input of [{ ...fixture(), username: deleted.username }, { ...fixture(), mobile: deleted.mobile },
      { ...fixture(), username: active.username }, { ...fixture(), mobile: active.mobile },
      { ...fixture(), email: deleted.email.toUpperCase() }, { ...fixture(), email: active.email.toUpperCase() }]) {
      const id = await begin(input);
      const result = await verify(id, latestCode(input.mobile));
      assert.equal(result.status, 409);
      assert.deepEqual(result.data, { error: 'Registration could not be completed.' });
      assert.equal((await challenge(id)).consumed_at, null);
      assert.equal((await db.registrationAttempt.findUniqueOrThrow({ where: { id } })).completed_at, null);
    }
    assert.equal(await db.userAccount.count({ where: { OR: [
      { username_key: { in: [active.username, deleted.username] } },
      { mobile_key: { in: [active.mobile, deleted.mobile] } },
    ] } }), 2);
  });
});
