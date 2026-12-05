import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { verifyPassword } from '../dist/password.js';

const password = randomBytes(24).toString('base64url');
const username = `fixture-admin-${randomUUID()}`;
const email = `${username}@example.test`;
const genericError = { error: 'Authentication failed.' };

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

function childProcess(command, args, options, onOutput) {
  const child = spawn(command, args, options);
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      onOutput?.(output, child);
    });
  }
  const exited = once(child, 'close');
  return { child, exited, output: () => output };
}

async function provision(env, identifier, address, input) {
  const path = fileURLToPath(new URL('../scripts/provision-admin.mjs', import.meta.url));
  const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const args = [process.execPath, path, identifier, address].map(shellQuote).join(' ');
  assert.equal(args.includes(input), false);
  let sent = false;
  const cli = childProcess('script', ['--quiet', '--return', '--command', args, '/dev/null'], {
    env, signal: AbortSignal.timeout(10_000),
  }, (output, child) => {
    if (!sent && output.includes('password (hidden):')) {
      sent = true;
      child.stdin.write(input + '\r');
    }
  });
  const [code] = await cli.exited;
  assert.equal(sent, true);
  assert.equal(code, 0);
  assert.equal(cli.output().includes(input), false);
  return cli.output();
}

test('admin authentication through the built API and isolated PostgreSQL', { timeout: 40_000 }, async (t) => {
  const testDatabase = isolatedUrl();
  const env = {
    ...process.env, DATABASE_URL: testDatabase, PORT: '0', HOST: '127.0.0.1',
    ADMIN_LOGIN_FAILURE_THRESHOLD: '5', ADMIN_LOGIN_LOCK_SECONDS: '900', ADMIN_SESSION_TTL_SECONDS: '3600',
  };
  const db = getDatabase(testDatabase);
  const userId = randomUUID();
  let adminId;
  const unknownAttemptIds = [];
  t.after(async () => {
    try {
      if (adminId) {
        await db.authSession.deleteMany({ where: { admin_id: adminId } });
        await db.loginAttempt.deleteMany({ where: { admin_id: adminId } });
        await db.adminAccount.delete({ where: { id: adminId } });
      }
      await db.loginAttempt.deleteMany({ where: { id: { in: unknownAttemptIds } } });
      await db.authSession.deleteMany({ where: { user_id: userId } });
      await db.userAccount.deleteMany({ where: { id: userId } });
    } finally {
      await disconnectDatabase();
    }
  });
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  assert.equal(await db.adminAccount.count(), 0, 'Requires an isolated database without a provisioned admin.');

  const provisionResults = await Promise.all([provision(env, username, email, password), provision(env, username, email, password)]);
  const admin = await db.adminAccount.findFirstOrThrow({ where: { username_key: username } });
  adminId = admin.id;
  await t.test('interactive provisioning is hidden, race-safe and never overwrites', async () => {
    assert.equal(provisionResults.filter(output => output.includes('Super Admin created.')).length, 1);
    assert.equal(provisionResults.filter(output => output.includes('Super Admin already exists.')).length, 1);
    const repeated = await provision(env, 'unused-alternative', 'unused@example.test', password + 'different');
    assert.match(repeated, /Super Admin already exists/);
    assert.equal(await db.adminAccount.count(), 1);
    assert.deepEqual(await db.adminAccount.findFirst(), admin);
    assert.match(admin.password_hash, /^\$argon2id\$/);
    assert.equal(await verifyPassword(admin.password_hash, password), true);
  });

  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  let ready;
  const listening = new Promise(resolve => { ready = resolve; });
  const api = childProcess(process.execPath, [entry], { env, signal: AbortSignal.timeout(38_000) }, (output) => {
    const match = /CIN\+ API listening on 127\.0\.0\.1:(\d+)/.exec(output);
    if (match) ready(`http://127.0.0.1:${match[1]}`);
  });
  const rawTokens = [];
  t.after(async () => {
    api.child.kill('SIGTERM');
    const [code] = await api.exited;
    assert.equal(code, 0);
    assert.equal(api.output().includes(password), false);
    for (const token of rawTokens) assert.equal(api.output().includes(token), false);
  });
  const base = await Promise.race([
    listening, api.exited.then(() => { throw new Error('Built API exited before listening.'); }),
  ]);
  const call = (path, options = {}) => fetch(base + path, { ...options, signal: AbortSignal.timeout(8000) });
  const login = (identifier, secret = password) => call('/admin/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password: secret }),
  });
  const logout = token => call('/admin/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  async function session(response) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { token, expiresAt } = await response.json();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(token, 'base64url').length, 32);
    const digest = createHash('sha256').update(token).digest();
    const row = await db.authSession.findUniqueOrThrow({ where: { token_digest: digest } });
    assert.equal(row.admin_id, adminId);
    assert.equal(row.user_id, null);
    assert.equal(row.domain, 'admin');
    assert.equal(row.revoked_at, null);
    assert.equal(row.expires_at.toISOString(), expiresAt);
    assert.equal(row.expires_at - row.created_at, 3_600_000);
    rawTokens.push(token);
    return { token, row };
  }
  async function rejected(response) {
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), genericError);
  }

  await t.test('only the username issues digest-only admin sessions; credential errors are equivalent', async () => {
    await session(await login(username));
    await session(await login(username.toUpperCase()));
    await rejected(await login(username, 'wrong'));
    const existingUnknown = await db.loginAttempt.findMany({ where: { domain: 'admin', admin_id: null }, select: { id: true } });
    await rejected(await login(email));
    await rejected(await login('unknown-identifier'));
    const unknown = await db.loginAttempt.findMany({
      where: { domain: 'admin', admin_id: null, id: { notIn: existingUnknown.map(row => row.id) } },
    });
    unknownAttemptIds.push(...unknown.map(row => row.id));
    assert.equal(unknown.length, 2);
    assert.ok(unknown.every(row => row.user_id === null && row.outcome === 'failure'));
    await session(await login(username));
  });

  const loadAdmin = () => db.adminAccount.findUniqueOrThrow({ where: { id: adminId } });
  async function expireLock() {
    await db.$executeRaw`
      UPDATE "AdminAccount" SET login_locked_until = (
        SELECT max(occurred_at) + interval '1 microsecond' FROM "LoginAttempt" WHERE admin_id = ${adminId}::uuid
      ) WHERE id = ${adminId}::uuid
    `;
  }

  await t.test('fifth consecutive failure locks; success resets; lock expiry and normalized username sharing work', async () => {
    for (let i = 0; i < 3; i++) await rejected(await login(username.toUpperCase(), 'wrong'));
    await session(await login(username));
    for (let i = 0; i < 4; i++) {
      await rejected(await login(i % 2 ? username.toUpperCase() : username, 'wrong'));
      assert.equal((await loadAdmin()).login_locked_until, null);
    }
    await rejected(await login(username.toUpperCase(), 'wrong'));
    const deadline = (await loadAdmin()).login_locked_until;
    const fifth = await db.loginAttempt.findFirstOrThrow({ where: { admin_id: adminId }, orderBy: { occurred_at: 'desc' } });
    assert.equal(deadline - fifth.occurred_at, 900_000);
    await rejected(await login(username));
    await rejected(await login(username.toUpperCase(), 'wrong'));
    assert.deepEqual((await loadAdmin()).login_locked_until, deadline);
    await expireLock();
    await rejected(await login(username.toUpperCase(), 'wrong'));
    assert.ok((await loadAdmin()).login_locked_until < new Date());
    await session(await login(username.toUpperCase()));
    assert.equal((await loadAdmin()).login_locked_until, null);
  });

  await t.test('concurrent attempts serialize across username spellings and cannot issue a session while locked', async () => {
    const responses = await Promise.all(Array.from({ length: 6 }, (_, i) => login(i % 2 ? username.toUpperCase() : username, 'wrong')));
    for (const response of responses) await rejected(response);
    const lock = (await loadAdmin()).login_locked_until;
    assert.ok(lock > new Date());
    await rejected(await login(username.toUpperCase()));
    assert.deepEqual((await loadAdmin()).login_locked_until, lock);
    await expireLock();
    await session(await login(username));

    const before = await db.loginAttempt.count({ where: { admin_id: adminId } });
    const mixed = await Promise.all([login(username.toUpperCase()), ...Array.from({ length: 5 }, () => login(username, 'wrong'))]);
    if (mixed[0].status === 200) await session(mixed[0]);
    else await rejected(mixed[0]);
    for (const response of mixed.slice(1)) await rejected(response);
    const events = await db.loginAttempt.findMany({ where: { admin_id: adminId }, orderBy: { occurred_at: 'asc' } });
    const outcomes = events.slice(before).map(row => row.outcome);
    assert.equal(outcomes.length, 6);
    assert.equal(outcomes.filter(value => value === 'success').length, Number(mixed[0].status === 200));
    const consecutiveFailures = outcomes.length - outcomes.lastIndexOf('success') - 1;
    assert.equal((await loadAdmin()).login_locked_until > new Date(), consecutiveFailures >= 5);
    if ((await loadAdmin()).login_locked_until) await expireLock();
    await session(await login(username));
  });

  await t.test('logout revokes only the current session and rejects expired, revoked and ordinary sessions', async () => {
    const first = await session(await login(username));
    const second = await session(await login(username.toUpperCase()));
    const third = await session(await login(username));
    await db.authSession.update({ where: { id: third.row.id }, data: { expires_at: new Date(0) } });
    await rejected(await logout(third.token));
    await db.userAccount.create({ data: {
      id: userId, username_key: userId, mobile_key: userId, registered_email_key: userId + '@example.test', mobile_verified_at: new Date(), password_hash: 'test', status: 'active',
    } });
    const userToken = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: {
      id: randomUUID(), user_id: userId, domain: 'user', token_digest: createHash('sha256').update(userToken).digest(),
      created_at: new Date(), expires_at: new Date(Date.now() + 3600_000),
    } });
    await rejected(await logout(userToken));
    const loggedOut = await logout(first.token);
    assert.equal(loggedOut.status, 204);
    assert.equal(loggedOut.headers.get('cache-control'), 'no-store');
    assert.ok((await db.authSession.findUniqueOrThrow({ where: { id: first.row.id } })).revoked_at);
    await rejected(await logout(first.token));
    assert.equal((await db.authSession.findUniqueOrThrow({ where: { id: second.row.id } })).revoked_at, null);
    assert.equal((await logout(second.token)).status, 204);
  });

  await t.test('HTTP and OpenAPI expose only the intended admin authentication routes', async () => {
    const invalid = await call('/admin/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.headers.get('cache-control'), 'no-store');
    assert.equal((await call('/admin/auth/register', { method: 'POST' })).status, 404);
    const document = await (await call('/openapi.json')).json();
    assert.equal(document.components.securitySchemes.adminBearer.scheme, 'bearer');
    assert.deepEqual(document.paths['/admin/auth/logout'].post.security, [{ adminBearer: [] }]);
    assert.deepEqual(document.paths['/admin/auth/login'].post.requestBody.content['application/json'].schema.required,
      ['identifier', 'password']);
    assert.equal((await call('/health')).status, 200);
    assert.equal((await call('/docs/')).status, 200);
  });
});
