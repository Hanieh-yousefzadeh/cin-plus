import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Prisma } from '../dist/generated/prisma/client.js';
import { handleHttpError } from '../dist/http-error.js';
import { createShutdown } from '../dist/shutdown.js';

const entry = fileURLToPath(new URL('../dist/server.js', import.meta.url));

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('built server rejects missing or invalid DATABASE_URL without disclosing values', () => {
  const secret = 'test-password-not-for-logs';
  const scenarios = [
    [undefined, 'DATABASE_URL is required.'],
    [`https://role:${secret}@127.0.0.1/db`, 'DATABASE_URL must be a valid PostgreSQL connection URL with a database name.'],
    [`postgresql://role:${secret}%oops@127.0.0.1/db`, 'DATABASE_URL contains invalid URL encoding.'],
  ];
  for (const [url, message] of scenarios) {
    const env = { ...process.env, PORT: '3000' };
    delete env.DATABASE_URL;
    if (url !== undefined) env.DATABASE_URL = url;
    const result = spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 5_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), message);
    assert.ok(!result.stderr.includes(secret));
  }
});

test('HTTP errors distinguish database connectivity failures without exposing details', async (t) => {
  const testApp = express();
  const detail = 'private SQL and credentials';
  testApp.get('/database', async () => {
    throw new Prisma.PrismaClientKnownRequestError(detail, {
      code: 'P1001', clientVersion: '7.10.1',
    });
  });
  testApp.get('/ordinary', () => { throw new Error(detail); });
  testApp.use(handleHttpError);
  const server = createServer(testApp);
  const port = await listen(server);
  t.after(createShutdown(server, async () => {}));

  const unavailable = await fetch(`http://127.0.0.1:${port}/database`);
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: 'Service temporarily unavailable.' });
  const ordinary = await fetch(`http://127.0.0.1:${port}/ordinary`);
  assert.equal(ordinary.status, 500);
  assert.deepEqual(await ordinary.json(), { error: 'Internal server error.' });
});

test('shutdown drains an active response before disconnecting and only runs once', async (t) => {
  const received = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const server = createServer(async (_request, response) => {
    received.resolve();
    await finish.promise;
    response.end('done');
  });
  const port = await listen(server);
  let disconnects = 0;
  const shutdown = createShutdown(server, async () => { disconnects++; });
  t.after(async () => {
    finish.resolve();
    await shutdown();
  });

  const response = fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } });
  await received.promise;
  const stopping = shutdown();
  assert.equal(shutdown(), stopping);
  assert.equal(server.listening, false);
  assert.equal(disconnects, 0);
  finish.resolve();
  assert.equal(await (await response).text(), 'done');
  await stopping;
  assert.equal(disconnects, 1);
});

test('shutdown forces stalled requests closed and still disconnects the database', async (t) => {
  const received = Promise.withResolvers();
  const server = createServer(() => { received.resolve(); });
  const port = await listen(server);
  let disconnects = 0;
  const shutdown = createShutdown(server, async () => { disconnects++; }, { drainMs: 25 });
  t.after(async () => { await shutdown().catch(() => {}); });

  const response = fetch(`http://127.0.0.1:${port}/`);
  const dropped = assert.rejects(response);
  await received.promise;
  await assert.rejects(shutdown(), /Shutdown deadline exceeded/);
  await dropped;
  assert.equal(server.listening, false);
  assert.equal(disconnects, 1);
});

test('shutdown has a deadline for Prisma disconnection', async () => {
  const server = createServer();
  await listen(server);
  const disconnected = Promise.withResolvers();
  const shutdown = createShutdown(server, () => disconnected.promise, { disconnectMs: 25 });
  try {
    const stopping = shutdown();
    await assert.rejects(stopping, /Shutdown deadline exceeded/);
    assert.equal(shutdown(), stopping);
    assert.equal(server.listening, false);
  } finally {
    disconnected.resolve();
  }
});

test('built server handles SIGTERM followed by SIGINT while liveness stays independent of PostgreSQL', { timeout: 10_000 }, async (t) => {
  const reservation = createServer();
  const port = await listen(reservation);
  await createShutdown(reservation, async () => {})();
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port),
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unreachable',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill('SIGKILL'); });
  const exit = once(child, 'close');
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  await Promise.race([
    once(child.stdout, 'data'),
    exit.then(() => { throw new Error('Server exited before listening.'); }),
  ]);
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
  child.kill('SIGTERM');
  child.kill('SIGINT');
  assert.deepEqual(await exit, [0, null]);
  assert.equal(stderr, '');
});
