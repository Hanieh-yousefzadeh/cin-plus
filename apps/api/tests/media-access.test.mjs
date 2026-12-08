import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryToken } from '../dist/media/delivery-access.js';
import { createSessionToken } from '../dist/session-token.js';

test('media access uses the existing bearer format and distinguishes guests from invalid credentials', () => {
  const token = createSessionToken();
  assert.equal(deliveryToken(undefined), undefined);
  assert.equal(deliveryToken('Bearer ' + token), token);
  for (const header of ['', token, 'Basic ' + token, 'Bearer invalid']) {
    assert.throws(() => deliveryToken(header), { status: 401 });
  }
});
