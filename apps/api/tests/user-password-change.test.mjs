import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { passwordChangeInput } from '../dist/user-auth/input.js';

test('password change accepts only the two passwords and applies the existing byte limit', () => {
  const input = { currentPassword: ' current password ', newPassword: 'é'.repeat(512) };
  assert.deepEqual(passwordChangeInput(input), input);
  for (const body of [
    null, [], {}, { currentPassword: input.currentPassword }, { ...input, currentPassword: false },
    { ...input, newPassword: '' }, { ...input, newPassword: 'é'.repeat(513) },
    { ...input, accountId: 'another-account' },
  ]) assert.equal(passwordChangeInput(body), undefined);
});

test('OpenAPI exposes password change only to user sessions and declares an empty success response', () => {
  const { post } = openApiDocument.paths['/auth/password/change'];
  assert.deepEqual(post.security, [{ userBearer: [] }]);
  const { schema } = post.requestBody.content['application/json'];
  assert.deepEqual(schema.required, ['currentPassword', 'newPassword']);
  assert.equal(schema.additionalProperties, false);
  assert.equal(post.responses['204'].content, undefined);
  for (const code of [400, 401, 413, 415, 500, 503]) assert.ok(post.responses[code]);
});
