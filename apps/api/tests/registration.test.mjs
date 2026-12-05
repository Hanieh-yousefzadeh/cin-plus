import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { app } from '../dist/app.js';
import { registrationInput } from '../dist/registration/input.js';

const valid = {
  username: '  MovieFan  ', mobile: '۰۹۱۲-۳۴۵۶۷۸۹', password: 'test password',
  passwordConfirmation: 'test password', email: '  Viewer@Example.Test ',
};

test('registration normalizes account identifiers and discards the confirmation', () => {
  assert.deepEqual(registrationInput(valid), {
    usernameKey: 'moviefan', mobileKey: '+989123456789', password: valid.password, emailKey: 'viewer@example.test',
  });
  for (const mobile of ['+98 (912) 3456789', '۰۰۹۸۹۱۲۳۴۵۶۷۸۹', '٠٩١٢٣٤٥٦٧٨٩']) {
    assert.equal(registrationInput({ ...valid, mobile }).mobileKey, '+989123456789');
  }
  assert.equal(registrationInput({ ...valid, email: undefined }).emailKey, undefined);
  for (const overrides of [
    { username: 'invalid name' }, { mobile: '+982112345678' }, { mobile: '91234' }, { email: 'invalid' },
    { email: null }, { passwordConfirmation: undefined }, { passwordConfirmation: 'mismatch' },
    { password: '' }, { password: 'ی'.repeat(600), passwordConfirmation: 'ی'.repeat(600) },
  ]) {
    assert.equal(registrationInput({ ...valid, ...overrides }), undefined);
  }
});

test('default API disables registration delivery and describes all registration routes', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/auth/registration', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(valid),
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { error: 'Registration is temporarily unavailable.' });
  const { paths } = await (await fetch(base + '/openapi.json')).json();
  assert.deepEqual(paths['/auth/registration'].post.requestBody.content['application/json'].schema.required,
    ['username', 'mobile', 'password', 'passwordConfirmation']);
  assert.ok(paths['/auth/registration/{registrationId}/resend'].post.responses['429']);
  assert.ok(paths['/auth/registration/{registrationId}/verify'].post.responses['201']);
});
