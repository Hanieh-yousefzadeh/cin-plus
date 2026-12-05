import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { startServer } from '../dist/server.js';

test('built API shares a Prisma pool, queries isolated PostgreSQL and closes the connection', async (t) => {
  const value = process.env.TEST_DATABASE_URL;
  const url = URL.parse(value ?? '');
  if (!value || !url || !['postgresql:', 'postgres:'].includes(url.protocol)
      || url.hostname !== '127.0.0.1' || url.port !== '55433'
      || url.pathname !== '/cin_plus_test' || url.username !== 'cin_plus_test' || url.search || url.hash) {
    throw new Error('Set TEST_DATABASE_URL to the isolated local Compose test database.');
  }

  const { server, database, shutdown } = await startServer('127.0.0.1', 0, value);
  t.after(async () => {
    await shutdown();
    await disconnectDatabase();
  });

  assert.equal(getDatabase(), database);
  const [target] = await database.$queryRaw`
    SELECT 1 AS ok, current_database()::text AS db, current_user::text AS role, pg_backend_pid() AS pid
  `;
  assert.deepEqual({ ok: target.ok, db: target.db, role: target.role },
    { ok: 1, db: 'cin_plus_test', role: 'cin_plus_test' });

  await assert.rejects(database.$queryRaw`SELECT FROM WHERE`, (error) => {
    assert.equal(error.code, 'P2010');
    assert.equal(error.meta?.driverAdapterError?.cause?.originalCode, '42601');
    return true;
  });

  const health = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const stopped = shutdown();
  assert.equal(shutdown(), stopped);
  await stopped;
  assert.equal(server.listening, false);

  const [connection] = await getDatabase(value).$queryRaw`
    SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = ${target.pid}::int) AS "open"
  `;
  assert.equal(connection.open, false);
});
