import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { crc32 } from 'node:zlib';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../dist/app.js';
import { LocalMediaStorage } from '../dist/media/storage.js';
import { startHttpServer } from '../dist/server.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';

async function isolatedDatabase() {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash);
  const db = getDatabase(url.href);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });
  return db;
}

async function createAccount(db, id) {
  return db.userAccount.create({ data: {
    id, username_key: 'request-' + id, mobile_key: id, mobile_verified_at: new Date(),
    registered_email_key: id + '@example.test', password_hash: 'fixture', status: 'active',
  } });
}

async function createSession(db, owner, domain, expiresAt = new Date(Date.now() + 120000)) {
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    id: randomUUID(), domain, ...(domain === 'admin' ? { admin_id: owner } : { user_id: owner }),
    token_digest: createHash('sha256').update(token).digest(),
    created_at: new Date(Date.now() - 10000), expires_at: expiresAt,
  } });
  return token;
}

test('support tickets on isolated PostgreSQL', { timeout: 45000 }, async t => {
  const db = await isolatedDatabase();
  const users = [randomUUID(), randomUUID()];
  const adminId = randomUUID();
  const directory = await mkdtemp(join(tmpdir(), 'cin-support-storage-'));
  const senders = {};
  let http;
  t.after(async () => {
    try {
      const tickets = await db.supportConversation.findMany({ where: { owner_user_id: { in: users } }, select: { id: true } });
      await db.supportAttachment.deleteMany({ where: { message: { conversation_id: { in: tickets.map(row => row.id) } } } });
      await db.supportMessage.deleteMany({ where: { conversation_id: { in: tickets.map(row => row.id) } } });
      await db.supportConversation.deleteMany({ where: { owner_user_id: { in: users } } });
      await db.authSession.deleteMany({ where: { OR: [{ user_id: { in: users } }, { admin_id: adminId }] } });
      await db.userAccount.deleteMany({ where: { id: { in: users }, deleted_at: null } });
      await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.userAccount.deleteMany({ where: { id: { in: users }, deleted_at: { not: null } } });
      });
      await db.adminAccount.deleteMany({ where: { id: adminId } });
    } finally {
      await rm(directory, { recursive: true, force: true });
      if (http) await http.shutdown();
      else await disconnectDatabase();
    }
  });
  for (const user of users) await createAccount(db, user);
  const [first, second] = await Promise.all(users.map(user => createSession(db, user, 'user')));
  await db.adminAccount.create({ data: { id: adminId, username_key: 'support-fixture', password_hash: 'fixture' } });
  const admin = await createSession(db, adminId, 'admin');
  http = await startHttpServer('127.0.0.1', 0, createApp(undefined, undefined, undefined, undefined, new LocalMediaStorage(directory), senders), disconnectDatabase);
  const base = 'http://127.0.0.1:' + http.server.address().port;
  async function call(path, method, token, body, key = randomUUID()) {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(10000), headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key && method === 'POST' && path.endsWith('/messages') ? { 'Idempotency-Key': key } : {}),
      ...(body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    }, body: body === undefined || body instanceof FormData ? body : JSON.stringify(body) });
    return { status: response.status, cache: response.headers.get('cache-control'),
      body: response.headers.get('content-type')?.includes('application/json') ? await response.json() : null };
  }
  const mine = '/me/support/tickets';
  const managed = '/admin/support/tickets';
  const create = (token, body = 'سلام') => call(mine, 'POST', token, { body });
  let id;
  let next;

  await t.test('validates and allows only one concurrent creation with one first message', async () => {
    assert.equal((await create()).status, 401);
    assert.equal((await create(admin)).status, 401);
    assert.equal((await create(first, ' \n\t ')).status, 400);
    assert.equal((await call(mine, 'POST', first, { body: 'valid', subject: 'extra' })).status, 400);
    const results = await Promise.all([create(first), create(first)]);
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    const created = results.find(result => result.status === 201);
    id = created.body.id;
    assert.equal(created.body.status, 'OPEN');
    assert.equal(created.body.message.body, 'سلام');
    assert.equal(created.cache, 'no-store');
    assert.equal(await db.supportMessage.count({ where: { conversation_id: id } }), 1);
  });

  await t.test('database rejects invalid sender, whitespace message, and a second open row', async () => {
    const message = { conversation_id: id, body: 'valid' };
    for (const sender of [{}, { sender_user_id: users[1] }, { sender_user_id: users[0], sender_admin_id: adminId },
      { sender_user_id: users[0], body: ' \n' }]) {
      await assert.rejects(db.supportMessage.create({ data: { id: randomUUID(), ...message, ...sender } }));
    }
    await assert.rejects(db.supportConversation.create({ data: { id: randomUUID(), owner_user_id: users[0] } }), { code: 'P2002' });
  });

  await t.test('separates ownership and administrator privileges', async () => {
    assert.equal((await call(managed, 'GET', first)).status, 401);
    assert.equal((await call(mine + '/' + id, 'GET', second)).status, 404);
    assert.equal((await call(mine + '/' + id + '/messages', 'POST', second, { body: 'other' })).status, 404);
    assert.equal((await call(mine + '/' + id + '/reopen', 'POST', second)).status, 404);
    assert.equal((await call(managed + '/' + id, 'GET', admin)).status, 200);
  });

  await t.test('serializes close, reopen and concurrent message writes', async () => {
    const [close, send] = await Promise.all([
      call(managed + '/' + id + '/close', 'POST', admin),
      call(mine + '/' + id + '/messages', 'POST', first, { body: 'racing write' }),
    ]);
    assert.equal(close.status, 204);
    assert.ok([201, 409].includes(send.status));
    assert.equal(await db.supportMessage.count({ where: { conversation_id: id } }), send.status === 201 ? 2 : 1);
    for (const [path, token] of [[mine, first], [managed, admin]]) {
      assert.equal((await call(path + '/' + id + '/messages', 'POST', token, { body: 'closed' })).status, 409);
      assert.equal((await call(path + '/' + id + '/messages', 'GET', token)).status, 200);
    }
    next = (await create(first, 'new')).body.id;
    assert.equal((await call(mine + '/' + id + '/reopen', 'POST', first)).status, 409);
    assert.equal((await db.supportConversation.findUnique({ where: { id } })).status, 'CLOSED');
    assert.equal((await call(managed + '/' + next + '/close', 'POST', admin)).status, 204);
    const opens = await Promise.all([id, next].map(ticket => call(mine + '/' + ticket + '/reopen', 'POST', first)));
    assert.deepEqual(opens.map(result => result.status).sort(), [204, 409]);
    const open = opens[0].status === 204 ? id : next;
    assert.equal((await call(managed + '/' + open + '/messages', 'POST', admin, { body: 'پاسخ' })).body.sender, 'admin');
    const history = await call(mine + '/' + open + '/messages?limit=1', 'GET', first);
    const page = await call(mine + '/' + open + '/messages?after=' + history.body.nextCursor, 'GET', first);
    assert.equal(history.body.items[0].sender, 'user');
    assert.equal(page.body.items.at(-1).body, 'پاسخ');
    const tickets = await call(mine + '?limit=1', 'GET', first);
    assert.equal(tickets.body.items[0].id, next);
    assert.equal((await call(mine + '?after=' + tickets.body.nextCursor, 'GET', first)).body.items[0].id, id);
  });

  let attachment;
  const settings = '/admin/support/attachment-settings';
  const download = (path, token) => fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
  function multipart(body, files) {
    const form = new FormData();
    if (body !== undefined) form.set('body', body);
    for (const [name, data] of files) form.append('attachments', new Blob([data], { type: 'application/octet-stream' }), name);
    return form;
  }
  await t.test('accepts attachments for initial and subsequent messages and streams only for authorized owners', async () => {
    const initial = await call(mine, 'POST', second, multipart('اول', [['first.txt', 'test text']]));
    assert.equal(initial.status, 201);
    const another = initial.body.id;
    const target = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const path = managed + '/' + target.id + '/messages';
    const reply = await call(path, 'POST', admin, multipart('فایل', [['safe.txt', 'سلام'], ['second.txt', 'tested']]));
    assert.equal(reply.status, 201);
    assert.equal(reply.body.attachments.length, 2);
    for (const file of reply.body.attachments) assert.deepEqual(Object.keys(file).sort(), ['format', 'id', 'mime_type', 'size_bytes']);
    const firstAttachment = reply.body.attachments.find(file => file.size_bytes === Buffer.byteLength('سلام'));
    attachment = { ticket: target.id, id: firstAttachment.id };
    const relative = '/' + attachment.ticket + '/attachments/' + attachment.id;
    const authorized = await download(mine + relative, first);
    assert.equal(authorized.status, 200);
    assert.equal(await authorized.text(), 'سلام');
    assert.equal(authorized.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(authorized.headers.get('cache-control'), 'no-store');
    assert.match(authorized.headers.get('content-disposition'), /^attachment; filename="attachment-/);
    assert.equal((await download(mine + relative, second)).status, 404);
    assert.equal((await download(mine + '/' + another + '/attachments/' + attachment.id, second)).status, 404);
    assert.equal((await download(managed + relative, first)).status, 401);
  });

  await t.test('rolls back messages and removes staged attachments on statement and deferred commit failures', async () => {
    const ticket = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const path = mine + '/' + ticket.id + '/messages';
    const where = { conversation_id: ticket.id };
    const count = () => Promise.all([
      db.supportMessage.count({ where }), db.supportAttachment.count({ where: { message: where } }),
    ]);
    const before = await count();
    const staged = (await readdir(join(directory, 'support'))).sort();
    const body = () => multipart('cleanup fixture', [['valid.txt', 'welcome'], ['rejected.txt', 'invalid size here']]);

    await db.$executeRaw`ALTER TABLE "SupportAttachment"
      ADD CONSTRAINT "support_test_statement_size" CHECK (size_bytes <> 17) NOT VALID`;
    try {
      const failed = await call(path, 'POST', first, body());
      assert.deepEqual([failed.status, failed.body], [500, { error: 'Internal server error.' }]);
      assert.deepEqual(await count(), before);
      assert.deepEqual((await readdir(join(directory, 'support'))).sort(), staged);
    } finally {
      await db.$executeRaw`ALTER TABLE "SupportAttachment" DROP CONSTRAINT "support_test_statement_size"`;
    }

    await db.$executeRaw`CREATE TABLE "SupportTestAllowedSize" (size integer PRIMARY KEY)`;
    try {
      await db.$executeRaw`INSERT INTO "SupportTestAllowedSize" VALUES (7)`;
      await db.$executeRaw`ALTER TABLE "SupportAttachment"
        ADD CONSTRAINT "support_test_deferred_size" FOREIGN KEY (size_bytes)
        REFERENCES "SupportTestAllowedSize" (size) DEFERRABLE INITIALLY DEFERRED NOT VALID`;
      try {
        const failed = await call(path, 'POST', first, body());
        // COMMIT errors come from the adapter and retain the existing 500 mapping.
        assert.deepEqual([failed.status, failed.body], [500, { error: 'Internal server error.' }]);
        assert.deepEqual(await count(), before);
        assert.deepEqual((await readdir(join(directory, 'support'))).sort(), staged);
      } finally {
        await db.$executeRaw`ALTER TABLE "SupportAttachment" DROP CONSTRAINT "support_test_deferred_size"`;
      }
    } finally {
      await db.$executeRaw`DROP TABLE "SupportTestAllowedSize"`;
    }

    const committed = await call(path, 'POST', first, body());
    assert.equal(committed.status, 201);
    assert.deepEqual(await count(), [before[0] + 1, before[1] + 2]);
    assert.equal((await readdir(join(directory, 'support'))).length, staged.length + 1);
    for (const attachment of committed.body.attachments) {
      const response = await download(mine + '/' + ticket.id + '/attachments/' + attachment.id, first);
      assert.equal(response.status, 200);
      assert.equal((await response.arrayBuffer()).byteLength, attachment.size_bytes);
    }
  });

  await t.test('applies settings and enforces per-file, count, aggregate and content limits', async () => {
    const target = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const path = mine + '/' + target.id + '/messages';
    const before = await db.supportMessage.count({ where: { conversation_id: target.id } });
    const stored = (await readdir(join(directory, 'support'))).sort();
    assert.equal((await call(settings, 'GET', first)).status, 401);
    const initial = await call(settings, 'GET', admin);
    assert.deepEqual(initial.body, { formats: ['PDF', 'JPG', 'JPEG', 'PNG', 'WEBP', 'TXT'], max_file_bytes: 10000000 });
    try {
      assert.equal((await call(settings, 'PATCH', admin, { formats: ['TXT'], max_file_bytes: 3 })).status, 200);
      assert.equal((await call(path, 'POST', first, multipart('bad', [['limit.txt', 'abcd']]))).status, 413);
      assert.equal((await call(path, 'POST', first, multipart('bad', [['disabled.png', 'a']]))).status, 400);
      assert.equal((await call(path, 'POST', first, multipart('bad', Array.from({ length: 4 }, () => ['extra.txt', 'a'])))).status, 413);
      assert.equal((await call(path, 'POST', first, multipart(undefined, [['missing.txt', 'a']]))).status, 400);
      assert.equal((await call(path, 'POST', first, multipart('bad', [['../safe.txt', 'a']]))).status, 400);
      assert.equal((await call(settings, 'PATCH', admin, { max_file_bytes: 30000000 })).status, 200);
      assert.equal((await call(path, 'POST', first, multipart('bad', [['a.txt', Buffer.alloc(16_000_000, 65)], ['b.txt', Buffer.alloc(14_000_001, 65)]]))).status, 413);
      assert.equal((await call(path, 'POST', first, multipart('bad', [['looksafe.txt', '<svg></svg>']]))).status, 400);
      assert.equal((await call(path, 'POST', first, multipart('good', [['exact.txt', 'abc']]))).status, 201);
    } finally {
      await call(settings, 'PATCH', admin, initial.body);
    }
    assert.equal(await db.supportMessage.count({ where: { conversation_id: target.id } }), before + 1);
    assert.equal((await readdir(join(directory, 'support'))).length, stored.length + 1);
  });

  await t.test('image validation distinguishes malformed files and unavailable or failed decoders and cleans staged files', async () => {
    const ticket = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const url = mine + '/' + ticket.id + '/messages';
    const good = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=16x16',
      '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
    const stored = (await readdir(join(directory, 'support'))).sort();
    const messages = await db.supportMessage.count({ where: { conversation_id: ticket.id } });
    const attachments = await db.supportAttachment.count({ where: { message: { conversation_id: ticket.id } } });
    const upload = bytes => call(url, 'POST', first, multipart('image', [['example.png', bytes]]));
    assert.equal((await upload(good.subarray(0, 20))).status, 400);
    const corrupt = Buffer.from(good);
    const idat = corrupt.indexOf('IDAT');
    const end = idat + 4 + corrupt.readUInt32BE(idat - 4);
    corrupt[idat + 4] = 0;
    corrupt.writeUInt32BE(crc32(corrupt.subarray(idat, end)), end);
    assert.equal((await upload(corrupt)).status, 400);
    const previous = process.env.PATH;
    const codecs = join(directory, 'test-codecs');
    await mkdir(codecs);
    try {
      process.env.PATH = codecs;
      const unavailable = await upload(good);
      assert.deepEqual([unavailable.status, unavailable.body.error], [503, 'Support image validation is temporarily unavailable.']);
      await writeFile(join(codecs, 'ffmpeg'), '#!/bin/sh\nprintf "private process diagnostic\\n" >&2\nexit 1\n', { mode: 0o700 });
      assert.equal((await upload(good)).status, 503);
      await writeFile(join(codecs, 'ffmpeg'), '#!/bin/sh\nprintf "Error submitting packet to decoder: Cannot allocate memory\\n" >&2\nexit 1\n');
      assert.equal((await upload(good)).status, 503);
      await writeFile(join(codecs, 'ffmpeg'), '#!/bin/sh\nexec /bin/sleep 30\n');
      assert.equal((await upload(good)).status, 503);
    } finally {
      process.env.PATH = previous;
    }
    assert.deepEqual((await readdir(join(directory, 'support'))).sort(), stored);
    assert.equal(await db.supportMessage.count({ where: { conversation_id: ticket.id } }), messages);
    assert.equal(await db.supportAttachment.count({ where: { message: { conversation_id: ticket.id } } }), attachments);
    assert.equal((await upload(good)).status, 201);
  });

  await t.test('user and admin retries return the same persisted message and scope the key to sender and ticket', async () => {
    const ticket = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const userPath = mine + '/' + ticket.id + '/messages';
    const adminPath = managed + '/' + ticket.id + '/messages';
    const key = randomUUID();
    const body = { body: 'once' };
    assert.equal((await call(userPath, 'POST', first, body, null)).status, 400);
    assert.equal((await call(adminPath, 'POST', admin, body, 'invalid')).status, 400);
    assert.equal((await call(userPath, 'POST', second, body, key)).status, 404);
    const user = await Promise.all(Array.from({ length: 4 }, () => call(userPath, 'POST', first, body, key)));
    assert.deepEqual(user.map(result => result.status).sort(), [200, 200, 200, 201]);
    assert.equal(new Set(user.map(result => result.body.id)).size, 1);
    assert.equal((await call(userPath, 'POST', first, { body: 'changed' }, key)).status, 409);
    assert.notEqual((await call(userPath, 'POST', first, body, randomUUID())).body.id, user[0].body.id);

    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    let sends = 0;
    senders.sms = { async send() {
      sends++;
      started.resolve();
      await release.promise;
    } };
    const reply = { ...body, deliveryChannel: 'sms' };
    const firstReply = call(adminPath, 'POST', admin, reply, key);
    let repeated;
    try {
      await Promise.race([started.promise, firstReply.then(() => assert.fail('No delivery attempt'))]);
      repeated = await call(adminPath, 'POST', admin, reply, key);
      assert.equal(repeated.status, 200);
      assert.deepEqual(repeated.body.delivery, { channel: 'sms', status: 'PENDING' });
      assert.equal((await call(adminPath, 'POST', admin, { ...reply, deliveryChannel: 'email' }, key)).status, 409);
    } finally {
      release.resolve();
    }
    const delivered = await firstReply;
    assert.equal(delivered.status, 201);
    assert.notEqual(delivered.body.id, user[0].body.id);
    assert.equal(delivered.body.id, repeated.body.id);
    const after = await call(adminPath, 'POST', admin, reply, key);
    assert.equal(after.status, 200);
    assert.deepEqual(after.body, delivered.body);
    assert.equal(sends, 1);
    assert.equal(await db.supportMessage.count({ where: { conversation_id: ticket.id, idempotency_key: key } }), 2);
    const original = await db.supportMessage.findUnique({ where: { id: delivered.body.id } });
    await assert.rejects(db.supportMessage.create({ data: { ...original, id: randomUUID() } }), { code: 'P2002' });

    assert.equal((await call(managed + '/' + ticket.id + '/close', 'POST', admin)).status, 204);
    assert.equal((await call(adminPath, 'POST', admin, reply, key)).status, 200);
    assert.equal((await call(adminPath, 'POST', admin, reply)).status, 409);
    assert.equal((await call(userPath, 'POST', first, body)).status, 409);
    assert.equal(sends, 1);
    assert.equal((await call(mine + '/' + ticket.id + '/reopen', 'POST', first)).status, 204);
  });

  await t.test('attachment retries compare file bytes and clean retry staging even after settings change', async () => {
    const ticket = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const url = mine + '/' + ticket.id + '/messages';
    const key = randomUUID();
    function submit(data) {
      return call(url, 'POST', first, multipart('with attachment', [['one.txt', data]]), key);
    }
    const created = await submit('original');
    assert.equal(created.status, 201);
    const stored = (await readdir(join(directory, 'support'))).sort();
    const current = await call(settings, 'GET', admin);
    try {
      assert.equal((await call(settings, 'PATCH', admin, { formats: [], max_file_bytes: 1 })).status, 200);
      const retry = await submit('original');
      assert.equal(retry.status, 200);
      assert.deepEqual(retry.body, created.body);
      assert.equal((await submit('modified')).status, 409);
    } finally {
      await call(settings, 'PATCH', admin, current.body);
    }
    assert.deepEqual((await readdir(join(directory, 'support'))).sort(), stored);
    assert.equal(await db.supportAttachment.count({ where: { message_id: created.body.id } }), 1);
  });

  await t.test('external delivery is optional, confirms only eligible destinations, and never owns the internal reply', async () => {
    const target = await db.supportConversation.findFirst({ where: { owner_user_id: users[0], status: 'OPEN' } });
    const path = managed + '/' + target.id + '/messages';
    const userPath = mine + '/' + target.id + '/messages';
    const reply = (body, deliveryChannel) => call(path, 'POST', admin, { body, deliveryChannel });
    const absent = await reply('internal only');
    assert.equal(absent.status, 201);
    assert.equal(absent.body.delivery, null);
    assert.equal((await reply('invalid', 'whatsapp')).status, 400);
    assert.equal((await call(userPath, 'POST', first, { body: 'spoof', deliveryChannel: 'sms' })).status, 400);
    const unavailable = await reply('unavailable email', 'email');
    assert.deepEqual(unavailable.body.delivery, { channel: 'email', status: 'UNAVAILABLE' });

    const emails = [];
    senders.email = { async send(payload) { emails.push(payload); } };
    const unverified = await reply('unverified email', 'email');
    assert.deepEqual(unverified.body.delivery, { channel: 'email', status: 'INELIGIBLE' });
    assert.equal(emails.length, 0);
    const account = await db.userAccount.findUnique({ where: { id: users[0] } });
    await db.userAccount.update({ where: { id: users[0] }, data: { verified_email_key: account.registered_email_key } });
    const confirmed = await reply('verified email', 'email');
    assert.deepEqual(confirmed.body.delivery, { channel: 'email', status: 'SENT' });
    assert.equal(emails.length, 1);
    assert.equal(emails[0].email, account.registered_email_key);
    assert.equal(emails[0].messageId, confirmed.body.id);

    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    senders.sms = { async send(payload) {
      entered.resolve(payload);
      await release.promise;
      throw new Error('Fake provider rejected the message.');
    } };
    const delivering = reply('persist before delivery', 'sms');
    try {
      const payload = await Promise.race([entered.promise, delivering.then(() => assert.fail('Sender was not called'))]);
      assert.equal(payload.mobile, account.mobile_key);
      assert.equal((await db.supportMessage.findUnique({ where: { id: payload.messageId } })).delivery_status, 'PENDING');
      const history = await call(userPath, 'GET', first);
      const internal = history.body.items.find(row => row.id === payload.messageId);
      assert.equal(internal.body, 'persist before delivery');
      assert.ok(!('delivery' in internal));
    } finally {
      release.resolve();
    }
    const failed = await delivering;
    assert.equal(failed.status, 201);
    assert.deepEqual(failed.body.delivery, { channel: 'sms', status: 'FAILED' });
    senders.sms = { async send() {} };
    const withFile = multipart('SMS accepted', [['notice.txt', 'example']]);
    withFile.set('deliveryChannel', 'sms');
    const successfulSms = await call(path, 'POST', admin, withFile);
    assert.equal(successfulSms.status, 201);
    assert.deepEqual(successfulSms.body.delivery, { channel: 'sms', status: 'SENT' });
    assert.equal(successfulSms.body.attachments.length, 1);
    const history = await call(path, 'GET', admin);
    assert.deepEqual(history.body.items.find(row => row.id === failed.body.id).delivery, failed.body.delivery);
    assert.ok(!JSON.stringify(history.body).includes(account.registered_email_key));
    assert.ok(!JSON.stringify(history.body).includes(account.mobile_key));
    await assert.rejects(db.supportMessage.create({ data: {
      id: randomUUID(), body: 'invalid', conversation_id: target.id, sender_user_id: users[0],
      external_channel: 'sms', delivery_status: 'PENDING',
    } }));
  });

  await t.test('soft deletion masks only identity and keeps admin history readable', async () => {
    assert.equal((await call('/admin/users/' + users[0], 'DELETE', admin)).status, 204);
    assert.equal((await call(mine + '/' + id, 'GET', first)).status, 401);
    const result = await call(managed + '/' + id, 'GET', admin);
    assert.deepEqual(result.body.requester, { label: 'حساب حذف‌شده' });
    const history = await call(managed + '/' + id + '/messages', 'GET', admin);
    assert.equal(history.body.items[0].body, 'سلام');
    const privateFile = await download(managed + '/' + attachment.ticket + '/attachments/' + attachment.id, admin);
    assert.equal(privateFile.status, 200);
    assert.equal(await privateFile.text(), 'سلام');
    assert.equal((await download(mine + '/' + attachment.ticket + '/attachments/' + attachment.id, first)).status, 401);
    assert.ok(!JSON.stringify([result, history]).includes(users[0]));
    const deadAccountReply = await call(managed + '/' + attachment.ticket + '/messages', 'POST', admin,
      { body: 'Internal history only', deliveryChannel: 'sms' });
    assert.equal(deadAccountReply.status, 201);
    assert.deepEqual(deadAccountReply.body.delivery, { channel: 'sms', status: 'INELIGIBLE' });
  });
});
