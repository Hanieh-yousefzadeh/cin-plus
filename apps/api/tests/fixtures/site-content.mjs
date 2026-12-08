import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { createApp } from '../../dist/app.js';
import { disconnectDatabase, getDatabase } from '../../dist/database.js';
import { startHttpServer } from '../../dist/server.js';

export async function siteFixture(t, cleanup, storage) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(['postgresql:', 'postgres:'].includes(url.protocol));
  assert.equal(url.host + url.pathname, '127.0.0.1:55433/cin_plus_test');
  assert.equal(url.username, 'cin_plus_test');
  assert.ok(!url.search && !url.hash);
  const db = getDatabase(url.href);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });

  const adminId = randomUUID();
  const userId = randomUUID();
  let server;
  t.after(async () => {
    try {
      await server?.shutdown();
      await cleanup(db);
    } finally {
      try {
        await db.authSession.deleteMany({ where: { OR: [{ admin_id: adminId }, { user_id: userId }] } });
        await db.adminAccount.deleteMany({ where: { id: adminId } });
        await db.userAccount.deleteMany({ where: { id: userId } });
      } finally { await disconnectDatabase(); }
    }
  });

  await db.adminAccount.create({ data: { id: adminId, username_key: 'site-fixture', password_hash: 'fixture' } });
  await db.userAccount.create({ data: { id: userId, username_key: userId, mobile_key: userId,
    registered_email_key: userId + '@example.test', mobile_verified_at: new Date(), password_hash: 'fixture', status: 'active' } });
  async function login(domain, expired = false) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await db.authSession.create({ data: {
      id: randomUUID(), domain, ...(domain === 'admin' ? { admin_id: adminId } : { user_id: userId }),
      token_digest: createHash('sha256').update(token).digest(), created_at: new Date(now - 60000),
      expires_at: new Date(expired ? now - 1000 : now + 300000),
    } });
    return token;
  }
  const admin = await login('admin');
  const user = await login('user');
  const expired = await login('admin', true);
  server = await startHttpServer('127.0.0.1', 0, createApp(undefined, undefined, undefined, undefined, storage), async () => {});
  const origin = 'http://127.0.0.1:' + server.server.address().port;

  async function call(path, { method = 'GET', token, body } = {}) {
    const res = await fetch(origin + path, {
      method, signal: AbortSignal.timeout(8000), headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: res.status === 204 ? undefined : await res.json() };
  }
  async function queuedWrite(path, lock, method, body, sessionChange) {
    const token = await login('admin');
    const digest = createHash('sha256').update(token).digest();
    let request;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${lock}::bigint)`;
      request = call(path, { method, token, body });
      void request.catch(() => {});
      // Wait for PostgreSQL to confirm that the request has passed middleware and is queued.
      const deadline = performance.now() + 2000;
      for (;;) {
        const [{ waiting }] = await tx.$queryRaw`
          SELECT EXISTS (
            SELECT 1 FROM pg_locks AS waiter
            WHERE waiter.locktype = 'advisory' AND NOT waiter.granted
              AND pg_backend_pid() = ANY(pg_blocking_pids(waiter.pid))
          ) AS waiting
        `;
        if (waiting) break;
        assert.ok(performance.now() < deadline, 'Site write did not wait for its transaction lock.');
        await pause(15);
      }
      await db.authSession.updateMany({
        where: { token_digest: digest },
        data: sessionChange === 'revoke' ? { revoked_at: new Date() } : { expires_at: new Date() },
      });
    });
    return request;
  }
  return { db, admin, user, expired, call, queuedWrite, origin, userId };
}
