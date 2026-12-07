import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadInput } from '../dist/media/uploads.js';
import { openApiDocument } from '../dist/openapi.js';

test('media upload validates byte counts and subtitle ownership references', () => {
  const id = '00000000-0000-0000-0000-000000000001';
  assert.deepEqual(uploadInput({ sizeBytes: '123', edition: 'original_fa_burned', subtitleSourceId: id }),
    { size: 123n, edition: 'original_fa_burned', subtitle: id });
  for (const body of [
    { sizeBytes: 123, edition: 'original' },
    { sizeBytes: '9223372036854775808', edition: 'original' },
    { sizeBytes: '4', edition: 'original_fa_burned' },
    { sizeBytes: '4', edition: 'persian_dubbed', subtitleSourceId: id },
  ]) assert.throws(() => uploadInput(body), { status: 400 });
});

test('media OpenAPI documents resumable chunks and scoped cancel and retry', () => {
  const paths = openApiDocument.paths;
  const part = paths['/admin/media/items/{item}/uploads/{upload}/parts/{part}'].put;
  assert.deepEqual(part.security, [{ adminBearer: [] }]);
  assert.equal(part.requestBody.content['application/octet-stream'].schema.format, 'binary');
  for (const [action, code] of [['cancel', 204], ['retry', 202]]) {
    const operation = paths['/admin/media/items/{item}/jobs/{job}/' + action].post;
    assert.deepEqual(operation.security, [{ adminBearer: [] }]);
    assert.ok(operation.responses[code]);
  }
});
