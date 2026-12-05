import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readAuthConfig } from '../dist/auth-config.js';
import { userLoginInput } from '../dist/user-auth/input.js';

const input = { username: '  Viewer  ', email: ' Viewer@Example.Test ', password: 'fixture password' };

test('password login requires username, registered email and password but no mobile', () => {
  assert.deepEqual(userLoginInput(input), {
    usernameKey: 'viewer', emailKey: 'viewer@example.test', password: input.password,
  });
  for (const changes of [
    { username: undefined }, { email: undefined }, { password: undefined },
    { email: '' }, { email: null }, { email: 'not-email' },
  ]) {
    assert.equal(userLoginInput({ ...input, ...changes }), undefined);
  }
});

test('user session policy defaults are separate and invalid settings fail before startup', () => {
  assert.deepEqual(readAuthConfig('USER', { ADMIN_LOGIN_FAILURE_THRESHOLD: '2' }),
    { failureThreshold: 5, lockSeconds: 900, sessionSeconds: 3600 });
  assert.deepEqual(readAuthConfig('USER', {
    USER_LOGIN_FAILURE_THRESHOLD: '3', USER_LOGIN_LOCK_SECONDS: '120', USER_SESSION_TTL_SECONDS: '600',
  }), { failureThreshold: 3, lockSeconds: 120, sessionSeconds: 600 });
  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  const result = spawnSync(process.execPath, [entry], {
    env: { ...process.env, USER_SESSION_TTL_SECONDS: 'invalid-fixture-value' },
    encoding: 'utf8', timeout: 3000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'USER_SESSION_TTL_SECONDS must be an integer between 1 and 2147483647.');
});
