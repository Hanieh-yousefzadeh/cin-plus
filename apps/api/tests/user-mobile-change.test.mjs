import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { mobileChangeInput, mobileChangeVerification } from '../dist/user-auth/input.js';

test('mobile change normalizes the number and rejects client-supplied owners and malformed OTPs', () => {
  assert.equal(mobileChangeInput({ mobile: '۰۹۱۲ ۳۴۵ ۶۷۸۹' }), '+989123456789');
  for (const body of [null, [], { mobile: '123' }, { mobile: '09123456789', accountId: 'anything' }]) {
    assert.equal(mobileChangeInput(body), undefined);
  }
  const challengeId = 'abcdefab-1234-5678-9012-abcdefabcdef';
  assert.deepEqual(mobileChangeVerification({ challengeId: challengeId.toUpperCase(), code: '012345' }),
    { challengeId, code: '012345' });
  for (const body of [{ challengeId: 'invalid', code: '012345' }, { challengeId, code: 123456 },
    { challengeId, code: '۱۲۳۴۵۶' }, { challengeId, code: '012345', userId: 'anything' }]) {
    assert.equal(mobileChangeVerification(body), undefined);
  }
});

test('OpenAPI declares the protected mobile change requests and success responses', () => {
  for (const [suffix, keys, status] of [['', ['mobile'], 202], ['/verify', ['challengeId', 'code'], 204]]) {
    const { post } = openApiDocument.paths['/auth/mobile/change' + suffix];
    assert.deepEqual(post.security, [{ userBearer: [] }]);
    assert.deepEqual(post.requestBody.content['application/json'].schema.required, keys);
    assert.equal(post.requestBody.content['application/json'].schema.additionalProperties, false);
    assert.ok(post.responses[status]);
    assert.ok(post.responses[503]);
  }
  assert.ok(openApiDocument.paths['/auth/mobile/change'].post.responses[429].headers['Retry-After']);
});
