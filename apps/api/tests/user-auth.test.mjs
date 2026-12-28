import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readAuthConfig } from '../src/auth-config.ts';
import { loginOtpIdentity, userLoginInput } from '../src/user-auth/input.ts';

const input = { username: '  Viewer  ', email: ' Viewer@Example.Test ', password: 'fixture password' };

test('legacy password login accepts both identifiers and still requires the complete legacy payload', () => {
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

test('password login accepts a single typed identifier and OTP accepts a normalized mobile number', () => {
  const { password } = input;
  assert.deepEqual(userLoginInput({ identifier: input.username, identifierType: 'username', password }), { usernameKey: 'viewer', password });
  assert.deepEqual(userLoginInput({ identifier: input.email, identifierType: 'email', password }), { emailKey: 'viewer@example.test', password });
  assert.equal(userLoginInput({ identifier: 'viewer', identifierType: 'email', password }), undefined);
  assert.deepEqual(loginOtpIdentity({ mobile: '۰۹۱۲۱۲۳۴۵۶۷' }), { mobileKey: '+989121234567' });
  assert.equal(loginOtpIdentity({ mobile: '123' }), undefined);
  assert.deepEqual(loginOtpIdentity({ ...input, mobile: '+989121234567' }), {
    usernameKey: 'viewer', emailKey: 'viewer@example.test',
  });
});

test('user session policy defaults are separate and invalid settings fail before startup', () => {
  assert.deepEqual(readAuthConfig('USER', { ADMIN_LOGIN_FAILURE_THRESHOLD: '2' }),
    { failureThreshold: 5, lockSeconds: 900, sessionSeconds: 3600 });
  assert.deepEqual(readAuthConfig('USER', {
    USER_LOGIN_FAILURE_THRESHOLD: '3', USER_LOGIN_LOCK_SECONDS: '120', USER_SESSION_TTL_SECONDS: '600',
  }), { failureThreshold: 3, lockSeconds: 120, sessionSeconds: 600 });
  const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  const result = spawnSync(process.execPath, [entry], {
    env: { ...process.env, USER_SESSION_TTL_SECONDS: 'invalid-fixture-value' },
    encoding: 'utf8', timeout: 3000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'USER_SESSION_TTL_SECONDS must be an integer between 1 and 2147483647.');
});
