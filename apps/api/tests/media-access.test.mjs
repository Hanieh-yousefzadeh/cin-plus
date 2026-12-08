import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryToken } from '../dist/media/delivery-access.js';
import { createSessionToken } from '../dist/session-token.js';
import { byteRange } from '../dist/media/delivery-download.js';
import { parseMediaPlaylist } from '../dist/media/delivery-hls.js';
import { openApiDocument } from '../dist/openapi.js';

test('media access uses the existing bearer format and distinguishes guests from invalid credentials', () => {
  const token = createSessionToken();
  assert.equal(deliveryToken(undefined), undefined);
  assert.equal(deliveryToken('Bearer ' + token), token);
  for (const header of ['', token, 'Basic ' + token, 'Bearer invalid']) {
    assert.throws(() => deliveryToken(header), { status: 401 });
  }
});

test('range parsing bounds offsets and playlist delivery rejects external URI tags', () => {
  assert.equal(byteRange('bytes=0-1, 4-5', 10n), undefined);
  assert.equal(byteRange('bytes=0-1,,4-5', 10n), undefined);
  assert.equal(byteRange('bytes= ,0-1, ,4-5,,', 10n), undefined);
  assert.deepEqual(byteRange('bytes=,, 4-5,', 10n), { start: 4, end: 5 });
  assert.equal(byteRange('bytes=,,10-,', 10n), null);
  assert.equal(byteRange('bytes=,,', 10n), null);
  assert.equal(byteRange('bytes=0-1' + ','.repeat(17), 10n), null);
  assert.deepEqual(byteRange('bytes=2-100', 5n), { start: 2, end: 4 });
  assert.deepEqual(byteRange('bytes=-9999999999999999999999', 5n), { start: 0, end: 4 });
  for (const value of ['bytes=-0', 'bytes=5-', 'bytes=3-2', 'bytes=1-2,foo', 'bytes=3-2,0-1']) assert.equal(byteRange(value, 5n), null);
  for (const tag of ['#EXT-X-MAP:URI="private"', '#EXT-X-KEY:URI="private"', '#EXT-X-MEDIA:URI="private"']) {
    assert.throws(() => parseMediaPlaylist('#EXTM3U\n' + tag + '\n#EXTINF:3,\n00000.ts\n#EXT-X-ENDLIST'), { status: 404 });
  }
});

test('OpenAPI exposes media bearer requirements, private cache and Range responses', () => {
  const entries = Object.entries(openApiDocument.paths).filter(([path]) => path.startsWith('/media/'));
  assert.equal(entries.length, 5);
  for (const [, { get }] of entries) {
    assert.deepEqual(get.security, [{}, { userBearer: [] }]);
    for (const status of [401, 403, 404]) assert.ok(get.responses[status]);
  }
  const download = entries.find(([path]) => path.endsWith('/video.mp4'))[1].get;
  assert.deepEqual(download.parameters.filter(parameter => parameter.in === 'header').map(parameter => parameter.name),
    ['Range', 'If-Range']);
  assert.equal(download.responses[206].headers['Cache-Control'].schema.enum[0], 'private, no-store');
  assert.ok(download.responses[206].headers['Content-Range']);
  assert.ok(download.responses[416].headers['Content-Range']);
});
