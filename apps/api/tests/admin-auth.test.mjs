import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readAdminAuthConfig } from '../dist/admin-auth/config.js';
import { dummyPasswordHash, hashPassword, verifyPassword } from '../dist/password.js';

test('Argon2id uses random salts and verifies passwords without a different algorithm', async () => {
  const first = await hashPassword('password fixture');
  const second = await hashPassword('password fixture');
  assert.match(first, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(first, 'password fixture'), true);
  assert.equal(await verifyPassword(first, 'wrong'), false);
  assert.equal(await verifyPassword(dummyPasswordHash, 'password fixture'), false);
  assert.equal(await verifyPassword(first.replace('argon2id', 'argon2i'), 'password fixture'), false);
});

test('admin settings have safe defaults and are validated before the API listens', () => {
  assert.deepEqual(readAdminAuthConfig({}), { failureThreshold: 5, lockSeconds: 900, sessionSeconds: 3600 });
  assert.deepEqual(readAdminAuthConfig({
    ADMIN_LOGIN_FAILURE_THRESHOLD: '2', ADMIN_LOGIN_LOCK_SECONDS: '30', ADMIN_SESSION_TTL_SECONDS: '120',
  }), { failureThreshold: 2, lockSeconds: 30, sessionSeconds: 120 });
  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  for (const [key, value] of [
    ['ADMIN_LOGIN_FAILURE_THRESHOLD', '0'],
    ['ADMIN_LOGIN_LOCK_SECONDS', '1.5'],
    ['ADMIN_SESSION_TTL_SECONDS', 'secret-invalid-value'],
  ]) {
    const env = { ...process.env, [key]: value };
    delete env.DATABASE_URL;
    const result = spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 3000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), `${key} must be an integer between 1 and 2147483647.`);
  }
});
