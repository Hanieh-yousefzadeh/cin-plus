import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supportMessageInput } from '../dist/support/input.js';
import { openApiDocument } from '../dist/openapi.js';

test('support requires a nonblank, bounded text body and preserves multiline messages', () => {
  assert.equal(supportMessageInput({ body: ' سلام\n پاسخ ' }), 'سلام\n پاسخ');
  for (const value of [{}, null, { body: '  ' }, { body: 'hi\x00' }, { body: 'a'.repeat(10001) }, { body: 'ok', subject: 'x' }]) {
    assert.throws(() => supportMessageInput(value), { status: 400 });
  }
});

test('support OpenAPI separates sessions and documents reopen conflicts', () => {
  const paths = openApiDocument.paths;
  assert.deepEqual(paths['/me/support/tickets/{ticketId}/reopen'].post.security, [{ userBearer: [] }]);
  assert.deepEqual(paths['/admin/support/tickets/{ticketId}/close'].post.security, [{ adminBearer: [] }]);
  assert.ok(paths['/me/support/tickets/{ticketId}/reopen'].post.responses[409]);
});
