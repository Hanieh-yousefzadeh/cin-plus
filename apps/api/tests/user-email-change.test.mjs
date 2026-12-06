import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { emailChangeInput, emailChangeToken } from '../dist/user-auth/input.js';

test('email change uses account normalization and accepts only the required fields', () => {
  const input = { email: '  New@Example.Test  ', currentPassword: ' current password ' };
  assert.deepEqual(emailChangeInput(input), { email: 'new@example.test', currentPassword: input.currentPassword });
  for (const body of [null, [], { email: input.email }, { ...input, email: 'invalid' },
    { ...input, currentPassword: '' }, { ...input, accountId: 'another-user' }]) {
    assert.equal(emailChangeInput(body), undefined);
  }
  const token = 'a'.repeat(43);
  assert.equal(emailChangeToken({ token }), token);
  for (const body of [{ token: 'bad' }, { token: 123 }, { token, email: input.email }]) {
    assert.equal(emailChangeToken(body), undefined);
  }
});

test('OpenAPI documents protected email change routes and rate-limit responses', () => {
  for (const [suffix, fields, success] of [['', ['email', 'currentPassword'], 202], ['/verify', ['token'], 204]]) {
    const { post } = openApiDocument.paths['/auth/email/change' + suffix];
    assert.deepEqual(post.security, [{ userBearer: [] }]);
    const { schema } = post.requestBody.content['application/json'];
    assert.deepEqual(schema.required, fields);
    assert.equal(schema.additionalProperties, false);
    assert.ok(post.responses[success]);
  }
  assert.ok(openApiDocument.paths['/auth/email/change'].post.responses[429].headers['Retry-After']);
});
