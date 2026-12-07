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

test('support validates document and image contents independently of the submitted filename', async t => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const { attachmentFormat, validateAttachment } = await import('../dist/support/file-content.js');
  const root = await mkdtemp(join(tmpdir(), 'cin-support-content-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'bytes');
  async function inspect(content, format) {
    await writeFile(path, content);
    await validateAttachment(path, format);
  }
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawRectangle({ x: 10, y: 10, width: 50, height: 50 });
  page.node.delete(PDFName.of('Annots')); // The supported static profile excludes annotations.
  const staticPdf = await pdf.save({ useObjectStreams: false });
  await inspect(staticPdf, 'PDF');
  const classic = Buffer.from(staticPdf).toString('latin1');
  const inUseEntry = /(\d{10}) (\d{5}) n(?= \n)/g;
  const [first, second] = [...classic.matchAll(inUseEntry)];
  const replaceOffset = (row, offset) => Buffer.from(
    classic.slice(0, row.index) + offset + classic.slice(row.index + 10), 'latin1');
  await assert.rejects(inspect(replaceOffset(first, '0000000000'), 'PDF'), { status: 400 });
  await assert.rejects(inspect(replaceOffset(first, second[1]), 'PDF'), { status: 400 });
  await assert.rejects(inspect(Buffer.from(classic.replace(/\/Root \d+ 0 R/, '/Root 9 0 R'), 'latin1'), 'PDF'), { status: 400 });
  await assert.rejects(inspect(Buffer.from(classic.replace(inUseEntry, '$1 $2 x'), 'latin1'), 'PDF'), { status: 400 });
  await assert.rejects(inspect(Buffer.from(classic.replace(/\/Parent \d+ 0 R/, '/Parent 1 1 R'), 'latin1'), 'PDF'), { status: 400 });
  pdf.catalog.set(PDFName.of('OpenAction'), pdf.context.obj({ S: 'JavaScript' }));
  await assert.rejects(inspect(await pdf.save({ useObjectStreams: false }), 'PDF'), { status: 400 });
  await assert.rejects(inspect(await pdf.save(), 'PDF'), { status: 400 });
  await assert.rejects(inspect(Buffer.from(staticPdf).subarray(0, -8), 'PDF'), { status: 400 });

  for (const [format, codec] of [['PNG', 'png'], ['JPG', 'mjpeg'], ['JPEG', 'mjpeg'], ['WEBP', 'libwebp']]) {
    const bytes = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=16x16',
      '-frames:v', '1', '-threads', '1', '-c:v', codec, '-f', 'image2pipe', 'pipe:1']);
    await inspect(bytes, format);
    await assert.rejects(inspect(bytes.subarray(0, 16), format), { status: 400 });
    await assert.rejects(inspect(Buffer.concat([bytes, Buffer.from('surplus data')]), format), { status: 400 });
    await assert.rejects(inspect('PNG in name only', format), { status: 400 });
  }
  assert.equal(attachmentFormat('image.JPEG'), 'JPEG');
  assert.throws(() => attachmentFormat('../image.JPEG'), { status: 400 });
  for (const plain of ['< 42', 'متن ساده\nUTF-8', 'if (a < b && b > 2)', '\uFEFFPersian and English فارسی']) {
    await inspect(plain, 'TXT');
  }
  for (const invalid of ['', '\uFEFF', Buffer.from([0xc3, 0x28]), Buffer.from([0x00, 0x01])]) {
    await assert.rejects(inspect(invalid, 'TXT'), { status: 400 });
  }
  await assert.rejects(inspect('<html></html>', 'TXT'), { status: 400 });
  await assert.rejects(inspect(Buffer.from([0x4d, 0x5a, 0x00, 0x00]), 'TXT'), { status: 400 });
});

test('support OpenAPI documents private downloads and bounded multipart arrays', () => {
  const paths = openApiDocument.paths;
  const multipart = paths['/me/support/tickets'].post.requestBody.content['multipart/form-data'].schema;
  assert.deepEqual(multipart.required, ['body']);
  assert.equal(multipart.properties.attachments.maxItems, 3);
  assert.equal(multipart.properties.attachments.items.format, 'binary');
  assert.deepEqual(paths['/admin/support/tickets/{ticketId}/attachments/{attachmentId}'].get.security, [{ adminBearer: [] }]);
});

test('only admin responses select external channels and OpenAPI distinguishes confirmed delivery', async () => {
  const { supportReplyInput } = await import('../dist/support/input.js');
  assert.deepEqual(supportReplyInput({ body: 'text', deliveryChannel: 'sms' }), { body: 'text', deliveryChannel: 'sms' });
  assert.throws(() => supportReplyInput({ body: 'text', deliveryChannel: 'email', email: 'override@example.test' }), { status: 400 });
  assert.throws(() => supportReplyInput({ body: 'text', deliveryChannel: 'other' }), { status: 400 });
  const paths = openApiDocument.paths;
  const user = paths['/me/support/tickets/{ticketId}/messages'].post;
  const admin = paths['/admin/support/tickets/{ticketId}/messages'].post;
  assert.ok(!('deliveryChannel' in user.requestBody.content['application/json'].schema.properties));
  assert.deepEqual(admin.requestBody.content['application/json'].schema.properties.deliveryChannel.enum, ['email', 'sms']);
  assert.deepEqual(admin.responses['201'].content['application/json'].schema.properties.delivery.properties.status.enum,
    ['PENDING', 'UNAVAILABLE', 'INELIGIBLE', 'SENT', 'FAILED']);
});

test('support message OpenAPI requires a UUID retry key and declares a replay response', () => {
  for (const prefix of ['me', 'admin']) {
    const post = openApiDocument.paths['/' + prefix + '/support/tickets/{ticketId}/messages'].post;
    const key = post.parameters.find(parameter => parameter.name === 'Idempotency-Key');
    assert.deepEqual([key.in, key.required, key.schema.format], ['header', true, 'uuid']);
    assert.ok(post.responses[200]);
    assert.ok(post.responses[409]);
  }
});

test('attachment staging retains files when commit confirmation is lost and keeps original errors if cleanup fails', async t => {
  const { mkdtemp, readFile, readdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Readable } = await import('node:stream');
  const { withMessageInput } = await import('../dist/support/attachments.js');
  const { Prisma } = await import('../dist/generated/prisma/client.js');
  const { LocalMediaStorage } = await import('../dist/media/storage.js');
  const directory = await mkdtemp(join(tmpdir(), 'cin-support-commit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const storage = new LocalMediaStorage(directory);
  async function request() {
    const form = new FormData();
    form.set('body', 'attachment');
    form.append('attachments', new Blob(['private payload']), 'one.txt');
    const input = new Request('http://localhost', { method: 'POST', body: form });
    return Object.assign(Readable.from([Buffer.from(await input.arrayBuffer())]), {
      headers: Object.fromEntries(input.headers), is: () => true, get: name => input.headers.get(name),
    });
  }
  const options = { replay: async () => undefined };
  const unknown = new Prisma.PrismaClientKnownRequestError('Commit acknowledgement lost.', {
    code: 'P2028', clientVersion: '7.10.1', meta: { operation: 'commit' },
  });
  let stagedKey;
  await assert.rejects(withMessageInput({}, await request(), storage, async (_body, files, finishWrite) => {
    stagedKey = files[0].object_key;
    await finishWrite(Promise.resolve({ id: 'message' }));
    throw unknown;
  }, options), error => error === unknown);
  assert.equal(await readFile(storage.path(stagedKey), 'utf8'), 'private payload');
  assert.equal((await readdir(join(directory, 'support'))).length, 1);

  const expired = new Prisma.PrismaClientKnownRequestError('Commit rejected because the transaction expired.', {
    code: 'P2028', clientVersion: '7.10.1', meta: { operation: 'commit', timeout: 40, timeTaken: 80 },
  });
  await assert.rejects(withMessageInput({}, await request(), storage, async (_body, _files, finishWrite) => {
    await finishWrite(Promise.resolve({ id: 'message' }));
    throw expired;
  }, options), error => error === expired);
  assert.equal((await readdir(join(directory, 'support'))).length, 1);

  const cleanup = t.mock.method(storage, 'remove', async () => { throw new Error('/private/fs/path'); });
  const log = t.mock.method(console, 'error', () => {});
  const rejected = new Error('Definite statement failure.');
  await assert.rejects(withMessageInput({}, await request(), storage, (_body, _files, finishWrite) =>
    finishWrite(Promise.reject(rejected)), options), error => error === rejected);
  assert.equal(cleanup.mock.callCount(), 1);
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['Support attachment staging cleanup failed.']]);
});
