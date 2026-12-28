import assert from 'node:assert/strict';
import crypto, { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, rmdir } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { createApp } from '../src/app.ts';
import { disconnectDatabase, getDatabase } from '../src/database.ts';
import { hashPassword } from '../src/password.ts';
import { localRecoveryCaptcha } from '../src/password-recovery/captcha.ts';
import { recoveryDeliveryFromEnvironment } from '../src/password-recovery/delivery.ts';
import { startHttpServer } from '../src/server.ts';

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

const accepted = { status: 202, data: { status: 'accepted' } };
const unauthorized = { status: 401, data: { error: 'Authentication failed.' } };
const digest = token => createHash('sha256').update(token).digest();
const wrongCode = code => code === '000000' ? '111111' : '000000';

test('local recovery CAPTCHA renders a PNG, consumes wrong answers, expires and rejects replay', async t => {
  const mocked = t.mock.method(crypto, 'randomInt', (min, max) => max === undefined
    ? min === 10_000 ? 1234 : 0
    : min);
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const captcha = localRecoveryCaptcha();
  const signal = new AbortController().signal;
  const first = await captcha.createCaptcha(signal);
  assert.equal(Buffer.from(first.png, 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(await captcha.verifyCaptcha(first.id, '1234', signal), true);
  assert.equal(await captcha.verifyCaptcha(first.id, '1234', signal), false);
  const wrong = await captcha.createCaptcha(signal);
  assert.equal(await captcha.verifyCaptcha(wrong.id, '9999', signal), false);
  assert.equal(await captcha.verifyCaptcha(wrong.id, '1234', signal), false);
  const expired = await captcha.createCaptcha(signal);
  t.mock.timers.tick(120_000);
  assert.equal(await captcha.verifyCaptcha(expired.id, '1234', signal), false);
});

test('private development recovery outbox writes actual code and legacy link messages', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cin-recovery-test-'));
  t.after(async () => {
    for (const name of await readdir(dir)) await rm(join(dir, name));
    await rmdir(dir);
  });
  const env = { NODE_ENV: 'development', DEV_RECOVERY_OUTBOX_DIR: dir };
  assert.throws(() => recoveryDeliveryFromEnvironment(env, '0.0.0.0'));
  assert.throws(() => recoveryDeliveryFromEnvironment({ ...env, NODE_ENV: 'production' }, '127.0.0.1'));
  const delivery = recoveryDeliveryFromEnvironment(env, '127.0.0.1');
  assert.equal(delivery.codes.mode, 'outbox');
  const email = 'fixture@example.test';
  const signal = new AbortController().signal;
  await delivery.codes.send({ email, code: '654321', signal });
  await delivery.send({ email, token: 'A'.repeat(43), signal });
  const messages = await Promise.all((await readdir(dir)).map(async name => JSON.parse(await readFile(join(dir, name), 'utf8'))));
  assert.equal(messages.length, 2);
  assert.ok(messages.every(message => message.to === email));
  assert.ok(messages.some(message => message.text.includes('654321')));
  assert.ok(messages.some(message => message.text === 'http://127.0.0.1:3001/reset-password?token=' + 'A'.repeat(43)));
});

test('recovery code endpoints fail closed without a provider', async t => {
  const { server, shutdown } = await startHttpServer('127.0.0.1', 0, createApp(), async () => {});
  t.after(shutdown);
  const base = `http://127.0.0.1:${server.address().port}/auth/password-recovery`;
  for (const [action, payload] of [
    ['challenge', {}],
    ['code', { identifierType: 'username', identifier: 'fixture', challengeId: 'fixture', answer: '1234' }],
    ['resend', { recoveryId: randomUUID() }],
    ['verify', { recoveryId: randomUUID(), code: '123456' }],
  ]) {
    const response = await fetch(base + '/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'Password recovery is temporarily unavailable.' });
  }
});

test('OTP login and email recovery on isolated PostgreSQL', { timeout: 35_000 }, async t => {
  const db = getDatabase(isolatedUrl());
  t.after(disconnectDatabase);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });

  const sms = [];
  const mail = [];
  const recoveryMail = [];
  const captchaIds = new Set();
  const users = [];
  const app = createApp({
    otpKey: randomBytes(32),
    sender: { async send({ mobile, code }) { sms.push({ mobile, code }); } },
  }, {
    async checkCaptcha(token) { return token === 'captcha-pass'; },
    async send({ email, token }) { mail.push({ email, token }); },
    codes: {
      key: randomBytes(32),
      async createCaptcha() {
        const id = randomUUID();
        captchaIds.add(id);
        return { id, png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/lkAAAAASUVORK5CYII=' };
      },
      async verifyCaptcha(id, answer) { return captchaIds.delete(id) && answer === '1234'; },
      async send({ email, code }) { recoveryMail.push({ email, code }); },
    },
  });
  const { server, shutdown } = await startHttpServer('127.0.0.1', 0, app, async () => {});
  t.after(async () => {
    await shutdown();
    const cleanup = getDatabase(isolatedUrl());
    const where = { in: users };
    try {
      await cleanup.authSession.deleteMany({ where: { user_id: where } });
      await cleanup.loginAttempt.deleteMany({ where: { user_id: where } });
      await cleanup.authChallenge.deleteMany({ where: { account_id: where } });
      await cleanup.passwordResetToken.deleteMany({ where: { account_id: where } });
      await cleanup.userAccount.deleteMany({ where: { id: where } });
    } finally {
      await disconnectDatabase();
    }
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const password = 'original-fixture-password';
  const passwordHash = await hashPassword(password);
  async function fixture() {
    const id = randomUUID();
    const mobile = '+98915' + randomInt(10_000_000).toString().padStart(7, '0');
    const username = `otp-${id}`;
    const email = `${username}@example.test`;
    await db.userAccount.create({ data: {
      id, username_key: username, registered_email_key: email, mobile_key: mobile,
      mobile_verified_at: new Date(), password_hash: passwordHash, status: 'active',
    } });
    users.push(id);
    return { id, mobile, username, email };
  }
  async function post(path, body, token, cookie) {
    const response = await fetch(base + '/auth/' + path, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const resetCookie = response.headers.get('set-cookie');
    return { status: response.status, data: response.status === 204 ? undefined : await response.json(),
      ...(resetCookie && { resetCookie }) };
  }
  const identity = user => ({ username: user.username, email: user.email });
  const issue = (user, extra) => post('login/otp', { ...identity(user), ...extra });
  const verify = (user, code) => post('login/otp/verify', { ...identity(user), code });
  const login = (user, secret = password) => post('login', { ...identity(user), password: secret });
  const recover = (type, identifier, extra) =>
    post('password-recovery', { identifierType: type, identifier, captcha: 'captcha-pass', ...extra });
  const reset = (token, secret = 'updated-fixture-password') =>
    post('password-recovery/reset', { token, password: secret, passwordConfirmation: secret });
  const challenge = user => db.authChallenge.findFirstOrThrow({
    where: { account_id: user.id, purpose: 'login' }, orderBy: { last_sent_at: 'desc' },
  });

  async function waitForDelivery(messages, key, value, count) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const matches = messages.filter(entry => entry[key] === value);
      if (matches.length === count) return matches[count - 1];
      await setTimeout(10);
    }
    assert.fail('Expected fake delivery did not occur');
  }

  await t.test('single-identifier passwords and mobile OTP issue sessions through the existing flow', async () => {
    const user = await fixture();
    for (const [identifierType, identifier] of [['username', user.username], ['email', user.email]]) {
      assert.equal((await post('login', { identifierType, identifier, password })).status, 200);
    }
    assert.deepEqual(await post('login/otp', { mobile: user.mobile }), accepted);
    const { code } = await waitForDelivery(sms, 'mobile', user.mobile, 1);
    const results = await Promise.all(Array.from({ length: 2 }, () => post('login/otp/verify', { mobile: user.mobile, code })));
    assert.deepEqual(results.map(row => row.status).sort(), [200, 401]);
  });

  await t.test('OTP uses only the stored mobile, hides unknown pairs and allows one concurrent consumption', async () => {
    const user = await fixture();
    assert.deepEqual(await issue({ ...user, email: 'not-the-registered@example.test' }), accepted);
    assert.equal(await db.authChallenge.count({ where: { account_id: user.id } }), 0);
    assert.deepEqual(await issue(user, { mobile: '+989123456789' }), accepted);
    const { code, mobile } = await waitForDelivery(sms, 'mobile', user.mobile, 1);
    assert.equal(mobile, user.mobile);
    const stored = await challenge(user);
    assert.equal(stored.expires_at - stored.last_sent_at, 300_000);
    assert.equal(stored.registration_id, null);
    assert.equal(stored.code_digest.length, 32);
    assert.equal(Buffer.from(stored.code_digest).includes(Buffer.from(code)), false);
    assert.equal(await db.loginAttempt.count({ where: { user_id: user.id } }), 0);
    assert.equal(await db.authSession.count({ where: { user_id: user.id } }), 0);
    for (let i = 0; i < 4; i++) assert.deepEqual(await login(user, 'wrong'), unauthorized);
    const results = await Promise.all([verify(user, code), verify(user, code)]);
    assert.deepEqual(results.map(row => row.status).sort(), [200, 401]);
    assert.ok((await challenge(user)).consumed_at);
    assert.equal(await db.authSession.count({ where: { user_id: user.id, domain: 'user', admin_id: null } }), 1);
    assert.equal((await db.userAccount.findUniqueOrThrow({ where: { id: user.id } })).login_locked_until, null);
    assert.ok(results.find(row => row.status === 200).data.token);
  });

  await t.test('five failed OTP checks share the password lock and locked accounts receive no code', async () => {
    const user = await fixture();
    await issue(user);
    const { code } = await waitForDelivery(sms, 'mobile', user.mobile, 1);
    const attempts = await Promise.all(Array.from({ length: 7 }, () => verify(user, wrongCode(code))));
    assert.ok(attempts.every(result => result.status === 401));
    const row = await challenge(user);
    assert.equal(row.attempt_count, 5);
    await db.authChallenge.update({ where: { id: row.id }, data: { last_sent_at: new Date(0) } });
    assert.deepEqual(await issue(user), accepted);
    assert.equal(await db.authChallenge.count({ where: { account_id: user.id, purpose: 'login' } }), 1);
    assert.deepEqual(await login(user), unauthorized);
    assert.deepEqual(await verify(user, code), unauthorized);
    assert.ok((await db.userAccount.findUniqueOrThrow({ where: { id: user.id } })).login_locked_until > new Date());

    const mixed = await fixture();
    await issue(mixed);
    const mixedCode = (await waitForDelivery(sms, 'mobile', mixed.mobile, 1)).code;
    for (let i = 0; i < 4; i++) assert.deepEqual(await login(mixed, 'wrong'), unauthorized);
    assert.deepEqual(await verify(mixed, wrongCode(mixedCode)), unauthorized);
    assert.equal((await challenge(mixed)).attempt_count, 1);
    assert.ok((await db.userAccount.findUniqueOrThrow({ where: { id: mixed.id } })).login_locked_until > new Date());
  });

  await t.test('expiry, resend cooldown and three rolling sends are isolated from mobile-change challenges', async () => {
    const user = await fixture();
    const initial = await Promise.all([issue(user), issue(user), issue(user)]);
    assert.ok(initial.every(result => result.status === 202));
    const { code } = await waitForDelivery(sms, 'mobile', user.mobile, 1);
    const first = await challenge(user);
    assert.equal(await db.authChallenge.count({ where: { account_id: user.id, purpose: 'login' } }), 1);
    await db.authChallenge.update({ where: { id: first.id }, data: { expires_at: new Date(0) } });
    assert.deepEqual(await verify(user, code), unauthorized);
    assert.equal((await challenge(user)).attempt_count, 0);

    await db.authChallenge.create({ data: {
      id: randomUUID(), account_id: user.id, purpose: 'mobile_change', mobile_key: user.mobile,
      code_digest: randomBytes(32), expires_at: new Date(Date.now() + 300_000),
      last_sent_at: new Date(), attempt_count: 0, resend_count: 0,
    } });
    for (const [offset, count] of [[61, 2], [61, 3]]) {
      const latest = await challenge(user);
      await db.authChallenge.update({ where: { id: latest.id }, data: { last_sent_at: new Date(Date.now() - offset * 1000) } });
      await issue(user);
      await waitForDelivery(sms, 'mobile', user.mobile, count);
      if (count === 2) {
        await db.authChallenge.update({ where: { id: first.id }, data: { last_sent_at: new Date(Date.now() - 122_000) } });
        assert.deepEqual(await verify(user, code), unauthorized);
      }
    }
    const third = await challenge(user);
    await db.authChallenge.update({ where: { id: third.id }, data: { last_sent_at: new Date(Date.now() - 61_000) } });
    assert.deepEqual(await issue(user), accepted);
    assert.equal(await db.authChallenge.count({ where: { account_id: user.id, purpose: 'login' } }), 3);
    await db.authChallenge.update({ where: { id: first.id }, data: { last_sent_at: new Date(Date.now() - 901_000) } });
    await issue(user);
    await waitForDelivery(sms, 'mobile', user.mobile, 4);
    assert.equal((await db.authChallenge.findFirstOrThrow({ where: { account_id: user.id, purpose: 'mobile_change' } })).revoked_at, null);
  });

  await t.test('CAPTCHA, generic responses, bound email delivery and one-time password recovery', async () => {
    const user = await fixture();
    assert.equal((await recover('username', user.username, { captcha: 'invalid' })).status, 400);
    assert.deepEqual(await recover('username', `unknown-${randomUUID()}`), accepted);
    assert.equal(mail.length, 0);
    const firstSession = (await login(user)).data.token;
    const secondSession = (await login(user)).data.token;
    assert.deepEqual(await recover('username', user.username, { email: 'attacker@example.test' }), accepted);
    const first = await waitForDelivery(mail, 'email', user.email, 1);
    assert.equal(mail.some(message => message.email === 'attacker@example.test'), false);
    const stored = await db.passwordResetToken.findUniqueOrThrow({ where: { token_digest: digest(first.token) } });
    assert.equal(stored.email_key, user.email);
    assert.equal(stored.expires_at - stored.created_at, 1_800_000);
    assert.equal(stored.account_id, user.id);
    assert.equal(stored.token_digest.length, 32);
    assert.deepEqual(await recover('email', user.email.toUpperCase()), accepted);
    assert.equal(await db.passwordResetToken.count({ where: { account_id: user.id } }), 1);
    await db.passwordResetToken.update({
      where: { id: stored.id }, data: { expires_at: new Date(0), created_at: new Date(Date.now() - 61_000) },
    });
    assert.equal((await reset(first.token)).status, 400);
    assert.deepEqual(await recover('email', user.email.toUpperCase()), accepted);
    const second = await waitForDelivery(mail, 'email', user.email, 2);
    assert.notEqual(first.token, second.token);
    const results = await Promise.all([reset(second.token), reset(second.token)]);
    assert.deepEqual(results.map(response => response.status).sort(), [204, 400]);
    assert.equal((await reset(second.token)).status, 400);
    for (const token of [firstSession, secondSession]) {
      assert.deepEqual(await post('logout', {}, token), unauthorized);
      assert.ok((await db.authSession.findUniqueOrThrow({ where: { token_digest: digest(token) } })).revoked_at);
    }
    assert.deepEqual(await login(user), unauthorized);
    assert.equal((await login(user, 'updated-fixture-password')).status, 200);
    const account = await db.userAccount.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(account.registered_email_key, user.email);
    assert.equal(account.verified_email_key, null);
    assert.equal(account.pending_email_key, null);
    const consumed = await db.passwordResetToken.findUniqueOrThrow({ where: { token_digest: digest(second.token) } });
    assert.ok(consumed.consumed_at);
  });

  await t.test('recovery codes enforce CAPTCHA, email binding, resend delay, expiry and single consumption', async () => {
    const user = await fixture();
    await db.userAccount.update({ where: { id: user.id }, data: { verified_email_key: user.email } });
    const begin = async (answer, identifier = user.username) => {
      const { data: { id } } = await post('password-recovery/challenge', {});
      return post('password-recovery/code', { identifierType: 'username', identifier, challengeId: id, answer });
    };
    assert.equal((await begin('0000')).status, 400);
    const unknown = await begin('1234', 'unknown-' + randomUUID());
    assert.equal(unknown.status, 202);
    assert.equal((await post('password-recovery/verify', { recoveryId: unknown.data.recoveryId, code: '123456' })).status, 400);
    const start = await begin('1234');
    assert.equal(start.status, 202);
    assert.deepEqual(Object.keys(start.data).sort(), Object.keys(unknown.data).sort());
    const recoveryId = start.data.recoveryId;
    const verifyCode = code => post('password-recovery/verify', { recoveryId, code });
    const resend = () => post('password-recovery/resend', { recoveryId });
    const first = await waitForDelivery(recoveryMail, 'email', user.email, 1);
    assert.deepEqual(await resend(), accepted);
    assert.equal(recoveryMail.length, 1);
    await db.passwordRecoveryCode.update({
      where: { id: recoveryId }, data: { expires_at: new Date(0), last_sent_at: new Date(Date.now() - 61_000) },
    });
    assert.equal((await verifyCode(first.code)).status, 400);
    assert.deepEqual(await resend(), accepted);
    const second = await waitForDelivery(recoveryMail, 'email', user.email, 2);
    assert.notEqual(first.code, second.code);
    assert.equal((await verifyCode(first.code)).status, 400);
    assert.equal((await db.passwordRecoveryCode.findUniqueOrThrow({ where: { id: recoveryId } })).attempt_count, 1);
    const results = await Promise.all([verifyCode(second.code), verifyCode(second.code)]);
    assert.deepEqual(results.map(row => row.status).sort(), [204, 400]);
    const success = results.find(row => row.status === 204);
    assert.equal(success.data, undefined);
    assert.match(success.resetCookie, /^cin_password_reset=[A-Za-z0-9_-]{43};.*HttpOnly.*SameSite=Strict/);
    const cookie = success.resetCookie.split(';')[0];
    const payload = { password: 'updated-fixture-password', passwordConfirmation: 'updated-fixture-password' };
    assert.equal((await post('password-recovery/reset', payload, undefined, cookie)).status, 204);
    assert.equal((await post('password-recovery/reset', payload, undefined, cookie)).status, 400);
  });

  await t.test('recovery code attempt limit cannot be bypassed by resending', async () => {
    const user = await fixture();
    await db.userAccount.update({ where: { id: user.id }, data: { verified_email_key: user.email } });
    const { data: { id: challengeId } } = await post('password-recovery/challenge', {});
    const payload = { identifierType: 'username', identifier: user.username, challengeId, answer: '1234' };
    const { data: { recoveryId } } = await post('password-recovery/code', payload);
    assert.equal((await post('password-recovery/code', payload)).status, 400);
    const first = await waitForDelivery(recoveryMail, 'email', user.email, 1);
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await post('password-recovery/verify', { recoveryId, code: wrongCode(first.code) })).status, 400);
    }
    await db.passwordRecoveryCode.update({ where: { id: recoveryId }, data: { last_sent_at: new Date(Date.now() - 61_000) } });
    assert.deepEqual(await post('password-recovery/resend', { recoveryId }), accepted);
    const second = await waitForDelivery(recoveryMail, 'email', user.email, 2);
    assert.equal((await post('password-recovery/verify', { recoveryId, code: second.code })).status, 400);
  });
});
