import assert from 'node:assert/strict';
import { fork, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { disconnectDatabase, getDatabase, normalizeDatabaseError } from '../dist/database.js';
import { Prisma } from '../dist/generated/prisma/client.js';
import { handleHttpError } from '../dist/http-error.js';
import { createShutdown } from '../dist/shutdown.js';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('built server rejects missing or invalid DATABASE_URL without disclosing values', () => {
  const secret = 'test-password-not-for-logs';
  const scenarios = [
    [undefined, 'DATABASE_URL is required.'],
    ['not-a-url', 'DATABASE_URL must be a valid PostgreSQL connection URL with a database name.'],
    [`https://role:${secret}@127.0.0.1/db`, 'DATABASE_URL must be a valid PostgreSQL connection URL with a database name.'],
    [`postgresql://role:${secret}%oops@127.0.0.1/db`, 'DATABASE_URL contains invalid URL encoding.'],
    ...['abc', '70000', '0', '-1', '1.5', ''].map((port) => [
      `postgresql://role:${secret}@127.0.0.1/db?port=${port}`,
      'DATABASE_URL contains an invalid or conflicting PostgreSQL port.',
    ]),
    [`postgresql://role:${secret}@127.0.0.1:5432/db?port=55433`,
      'DATABASE_URL contains an invalid or conflicting PostgreSQL port.'],
    [`postgresql://role:${secret}@127.0.0.1/db?host=other`,
      'DATABASE_URL contains a duplicate or unsupported connection option.'],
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

test('effective valid ports and supported SSL options pass startup validation', async () => {
  for (const url of [
    'postgresql://role:dummy@127.0.0.1/db?port=55433&sslmode=verify-full',
    'postgresql://role:dummy@127.0.0.1:55433/db?port=55433&sslmode=disable',
  ]) {
    assert.ok(getDatabase(url));
    await disconnectDatabase();
  }
});

test('startup rejects invalid effective TLS options before listening', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'cin-plus-tls-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const empty = join(directory, 'empty.pem');
  writeFileSync(empty, '');
  const cases = [
    ['uselibpqcompat=true&sslmode=verify-ca', {}],
    [`uselibpqcompat=true&sslmode=verify-ca&sslrootcert=${encodeURIComponent(empty)}`, {}],
    [`sslmode=verify-full&sslrootcert=${encodeURIComponent(join(directory, 'missing.pem'))}`, {}],
    ['sslmode=disable', { PGSSLNEGOTIATION: 'direct' }],
    ['sslmode=verify-full', { PGSSLNEGOTIATION: 'invalid' }],
  ];
  for (const [options, settings] of cases) {
    const secret = 'private-test-password';
    const url = `postgresql://role:${secret}@127.0.0.1/db?${options}`;
    const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', DATABASE_URL: url };
    delete env.PGSSLNEGOTIATION;
    delete env.PGSSLMODE;
    const result = spawnSync(process.execPath, [entry], {
      env: { ...env, ...settings }, encoding: 'utf8', timeout: 2_500,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^DATABASE_URL contains invalid PostgreSQL SSL options\.\s*$/);
    assert.ok(!result.stderr.includes(secret) && !result.stderr.includes(directory));
  }
});

test('startup rejects explicit SSL false with direct negotiation', async (t) => {
  for (const ssl of ['false', '0']) {
    await t.test(`ssl=${ssl}`, () => {
      const result = spawnSync(process.execPath, [entry], {
        env: { ...process.env, HOST: '127.0.0.1', PORT: '0',
          DATABASE_URL: `postgresql://role:private-test-password@127.0.0.1/db?ssl=${ssl}&sslnegotiation=direct` },
        encoding: 'utf8', timeout: 2_500,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr.trim(), 'DATABASE_URL contains invalid PostgreSQL SSL options.');
    });
  }
});

test('real pg starts plaintext or direct TLS according to the URL', { timeout: 10_000 }, async (t) => {
  let firstBytes;
  const sockets = new Set();
  const peer = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let received = Buffer.alloc(0);
    socket.on('data', (data) => {
      received = Buffer.concat([received, data]);
      if (received.length < 8) return;
      firstBytes = received;
      socket.end();
    });
  });
  const port = await listen(peer);
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((resolve) => peer.close(resolve));
  });

  for (const query of ['ssl=false&sslnegotiation=postgres', 'sslnegotiation=direct']) {
    firstBytes = undefined;
    const database = getDatabase(`postgresql://role:dummy@127.0.0.1:${port}/db?${query}`);
    try {
      await assert.rejects(database.$queryRaw`SELECT 1`);
      assert.ok(firstBytes);
      if (query.startsWith('ssl=false')) {
        assert.equal(firstBytes.readUInt32BE(4), 196608, 'plaintext PostgreSQL protocol 3.0 startup');
      } else {
        assert.equal(firstBytes[0], 22, 'direct negotiation starts with a TLS handshake record');
      }
    } finally {
      await disconnectDatabase();
    }
  }
});

test('startup rejects malformed or encrypted TLS material without disclosing it', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'cin-plus-tls-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const invalid = '-----BEGIN CERTIFICATE-----\nnot-valid-PEM\n-----END CERTIFICATE-----\n';
  const encryption = { format: 'pem', cipher: 'aes-256-cbc', passphrase: 'fixture-only' };
  const encryptedError = 'DATABASE_URL uses an encrypted PostgreSQL TLS private key. Configure an unencrypted PEM key.';
  const cases = [
    ['invalid key', 'sslkey', 'private-fixture-garbage', 'DATABASE_URL contains invalid PostgreSQL SSL options.'],
    ['malformed CA in a bundle', 'sslrootcert', rootCertificates[0] + '\n' + invalid, 'DATABASE_URL contains invalid PostgreSQL SSL options.'],
    ['malformed client cert', 'sslcert', invalid, 'DATABASE_URL contains invalid PostgreSQL SSL options.'],
    ['encrypted PKCS#8 key', 'sslkey', privateKey.export({ ...encryption, type: 'pkcs8' }), encryptedError],
    ['encrypted traditional PEM key', 'sslkey', privateKey.export({ ...encryption, type: 'sec1' }), encryptedError],
  ];
  for (const [name, option, material, message] of cases) {
    await t.test(name, () => {
      const path = join(directory, 'private fixture ' + option + '.pem');
      writeFileSync(path, material, { mode: 0o600 });
      const result = spawnSync(process.execPath, [entry], {
        env: { ...process.env, HOST: '127.0.0.1', PORT: '0',
          DATABASE_URL: `postgresql://role:private-test-password@127.0.0.1/db?sslmode=verify-full&${option}=${encodeURIComponent(path)}` },
        encoding: 'utf8', timeout: 2_500,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr.trim(), message);
    });
  }
});

test('pinned pg TLS modes accept valid CA and default-trust configurations', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'cin-plus-tls-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const ca = join(directory, 'root ca.pem');
  writeFileSync(ca, rootCertificates.slice(0, 2).join('\n'));
  const cert = join(directory, 'certificate.pem');
  writeFileSync(cert, rootCertificates[0]);
  const key = join(directory, 'key.pem');
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  writeFileSync(key, privateKey.export({ type: 'sec1', format: 'pem' }), { mode: 0o600 });
  const peer = createTcpServer();
  const port = await listen(peer);
  await new Promise((resolve) => peer.close(resolve));
  for (const query of [
    `uselibpqcompat=true&sslmode=verify-ca&sslrootcert=${encodeURIComponent(ca)}`,
    'uselibpqcompat=true&sslmode=verify-full',
    'sslmode=verify-ca',
    'uselibpqcompat=true&sslmode=require',
    'sslnegotiation=direct',
    `sslmode=verify-full&sslcert=${encodeURIComponent(cert)}`,
    `sslmode=verify-full&sslkey=${encodeURIComponent(key)}`,
  ]) {
    const database = getDatabase(`postgresql://role:dummy@127.0.0.1:${port}/db?${query}`);
    try {
      // A refused connection proves the real driver accepted the TLS options before dialing.
      await assert.rejects(database.$queryRaw`SELECT 1`, (error) => {
        assert.equal(error.cause?.meta?.driverAdapterError?.cause?.kind, 'DatabaseNotReachable');
        return true;
      });
    } finally {
      await disconnectDatabase();
    }
  }
});

test('HTTP errors distinguish nested adapter connectivity from SQL and unrelated failures', async (t) => {
  const testApp = express();
  const detail = 'private SQL and credentials';
  for (const [route, cause] of [
    ['/database', { kind: 'DatabaseNotReachable', host: 'private.host', port: 55433 }],
    ['/sql', { kind: 'postgres', code: '42601', message: detail }],
  ]) {
    testApp.get(route, async () => {
      throw normalizeDatabaseError(new Prisma.PrismaClientKnownRequestError(detail, {
        code: 'P2010', clientVersion: '7.10.1', meta: { driverAdapterError: { cause } },
      }));
    });
  }
  testApp.get('/ordinary', () => { throw new Error(detail); });
  testApp.use(handleHttpError);
  const server = createServer(testApp);
  const port = await listen(server);
  t.after(createShutdown(server, async () => {}));

  for (const [route, status, error] of [
    ['/database', 503, 'Service temporarily unavailable.'],
    ['/sql', 500, 'Internal server error.'],
    ['/ordinary', 500, 'Internal server error.'],
  ]) {
    const response = await fetch(`http://127.0.0.1:${port}${route}`);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
  }
});

for (const mode of ['refused', 'closed', 'timeout', 'transaction-refused']) {
  test(`PrismaPg ${mode} produces a safe HTTP 503`, { timeout: 10_000 }, async (t) => {
    const sockets = new Set();
    const peer = createTcpServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      if (mode === 'closed') socket.end();
    });
    const port = await listen(peer);
    const closePeer = () => new Promise((resolve) => peer.close(resolve));
    if (mode === 'refused' || mode === 'transaction-refused') await closePeer();
    t.after(async () => {
      for (const socket of sockets) socket.destroy();
      if (peer.listening) await closePeer();
    });

    const database = getDatabase(`postgresql://role:dummy@127.0.0.1:${port}/audit`);
    const testApp = express();
    let observed;
    let transactionCallbackReached = false;
    testApp.get('/', async () => {
      try {
        if (mode === 'transaction-refused') {
          await database.$transaction(async (tx) => {
            transactionCallbackReached = true;
            await tx.$queryRaw`SELECT 1`;
          });
        } else {
          await database.$queryRaw`SELECT 1`;
        }
      } catch (error) {
        observed = error.cause;
        throw error;
      }
    });
    testApp.use(handleHttpError);
    const server = createServer(testApp);
    const httpPort = await listen(server);
    t.after(createShutdown(server, disconnectDatabase));
    const response = await fetch(`http://127.0.0.1:${httpPort}/`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'Service temporarily unavailable.' });
    if (mode === 'refused') {
      assert.equal(observed?.code, 'P2010');
      assert.equal(observed?.meta?.driverAdapterError?.cause?.kind, 'DatabaseNotReachable');
    } else if (mode === 'transaction-refused') {
      assert.equal(transactionCallbackReached, false);
      assert.equal(observed?.name, 'DriverAdapterError');
      assert.equal(observed?.cause?.kind, 'DatabaseNotReachable');
    } else if (mode === 'timeout') {
      assert.equal(observed?.message, 'Connection terminated due to connection timeout');
    } else {
      assert.equal(observed?.message, 'Connection terminated unexpectedly');
    }
  });
}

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

test('importing app and server does not start HTTP, add signal handlers or import generated Prisma', () => {
  const app = new URL('../dist/app.js', import.meta.url).href;
  const server = new URL('../dist/server.js', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { Server } from 'node:net';
    const before = ['SIGINT', 'SIGTERM'].map((sig) => process.listenerCount(sig));
    Server.prototype.listen = () => assert.fail('import started HTTP');
    await import(${JSON.stringify(app)});
    await import(${JSON.stringify(server)});
    assert.deepEqual(['SIGINT', 'SIGTERM'].map((sig) => process.listenerCount(sig)), before);
    assert.equal(Object.hasOwn(globalThis, '__dirname'), false);
  `], { encoding: 'utf8', timeout: 5_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test('compiled production entrypoint runs with liveness independent of PostgreSQL', { timeout: 10_000 }, async (t) => {
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: '0',
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unreachable',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill('SIGKILL'); });
  const exit = once(child, 'close');
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const listening = Promise.withResolvers();
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout += chunk;
    const match = stdout.match(/CIN\+ API listening on 127\.0\.0\.1:(\d+)\n/);
    if (match) listening.resolve(Number(match[1]));
  });
  const port = await Promise.race([
    listening.promise,
    exit.then(() => { throw new Error('Server exited before listening.'); }),
  ]);
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
  child.kill('SIGTERM');
  assert.deepEqual(await exit, [0, null]);
  assert.equal(stderr, '');
});

for (const firstSignal of ['SIGINT', 'SIGTERM']) {
  const fail = firstSignal === 'SIGTERM';
  test(`process drains on ${firstSignal} with one cleanup${fail ? ' and exits nonzero on cleanup failure' : ''}`,
    { timeout: 10_000 }, async (t) => {
      const fixture = fileURLToPath(new URL('./fixtures/shutdown-process.mjs', import.meta.url));
      const child = fork(fixture, fail ? ['--fail-disconnect'] : [], { silent: true });
      t.after(() => { child.kill('SIGKILL'); });
      const exit = once(child, 'close');
      const events = [];
      child.on('message', (message) => events.push(message));
      let stderr = '';
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      function waitFor(event) {
        const found = events.find((message) => message.event === event);
        if (found) return Promise.resolve(found);
        let listener;
        const pending = new Promise((resolve) => {
          listener = (message) => { if (message.event === event) resolve(message); };
          child.on('message', listener);
        });
        return Promise.race([
          pending, exit.then(() => { throw new Error(`Child exited before ${event}.`); }),
        ]).finally(() => child.off('message', listener));
      }
      const { port } = await waitFor('ready');
      const socket = connect(port, '127.0.0.1');
      t.after(() => socket.destroy());
      let output = '';
      socket.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
      const closed = once(socket, 'close');
      await once(socket, 'connect');
      socket.write('GET /first HTTP/1.1\r\nHost: localhost\r\n\r\n');
      await waitFor('accepted');

      child.kill(firstSignal);
      await waitFor('draining');
      const secondSignal = firstSignal === 'SIGINT' ? 'SIGTERM' : 'SIGINT';
      child.kill(secondSignal);
      await waitFor(secondSignal);
      socket.write('GET /second HTTP/1.1\r\nHost: localhost\r\n\r\n');
      assert.equal((await waitFor('second')).status, 503);
      assert.ok(!events.some(({ event }) => ['finished', 'disconnect', 'unexpected-handler'].includes(event)));

      child.send('release');
      await closed;
      assert.deepEqual(await exit, [fail ? 1 : 0, null]);
      assert.match(output, /^HTTP\/1\.1 200 OK[\s\S]*first completedHTTP\/1\.1 503 Service Unavailable[\s\S]*Connection: close[\s\S]*Service temporarily unavailable\./i);
      assert.deepEqual(events.filter(({ event }) => ['draining', 'finished', 'disconnect'].includes(event))
        .map(({ event }) => event), ['draining', 'finished', 'disconnect']);
      assert.equal(stderr.trim(), fail ? 'CIN+ API could not shut down cleanly.' : '');
    });
}
