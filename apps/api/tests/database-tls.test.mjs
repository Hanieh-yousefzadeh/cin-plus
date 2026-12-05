import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer as createTlsServer, rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { leaf, root, tlsFixtureKey, wrongHostLeaf } from './fixtures/postgres-tls.mjs';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const sslError = 'DATABASE_URL contains invalid PostgreSQL SSL options.';
const duplicateError = 'DATABASE_URL contains a duplicate or unsupported connection option.';
const caseError = 'DATABASE_URL must use the lowercase ssl query option.';
const urlPrefix = 'postgresql://role:fixture-not-logged@127.0.0.1';
const traditional = tlsFixtureKey().export({ type: 'sec1', format: 'pem' });
const pkcs8 = tlsFixtureKey().export({ type: 'pkcs8', format: 'pem' });
const keyDer = tlsFixtureKey().export({ type: 'pkcs8', format: 'der' });

function temporaryFiles(t) {
  const directory = mkdtempSync(join(tmpdir(), 'cin-plus-strict-tls-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return (filename, content) => {
    const path = join(directory, filename);
    writeFileSync(path, content, { mode: 0o600 });
    return path;
  };
}

function assertStartupRejection(query, message) {
  const result = spawnSync(process.execPath, [entry], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', PGSSLNEGOTIATION: '', PGSSLMODE: '',
      DATABASE_URL: `${urlPrefix}/test?${query}` },
    encoding: 'utf8',
    timeout: 2_500,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), message);
}

test('SSL option spellings and duplicates are rejected before startup', async (t) => {
  for (const [name, query, message] of [
    ['uppercase false', 'SSL=false&sslnegotiation=direct', caseError],
    ['uppercase zero', 'SSL=0&sslnegotiation=direct', caseError],
    ['mixed case', 'Ssl=false&sslnegotiation=direct', caseError],
    ['encoded uppercase', '%53%53%4c=false&sslnegotiation=direct', caseError],
    ['duplicate canonical', 'ssl=false&ssl=1', duplicateError],
    ['duplicate encoded canonical', 'ssl=false&%73sl=1', duplicateError],
    ['conflicting case and canonical', 'ssl=1&Ssl=false', caseError],
    ['encoded canonical false with direct negotiation', '%73sl=false&sslnegotiation=direct', sslError],
  ]) {
    await t.test(name, () => assertStartupRejection(query, message));
  }
});

test('startup rejects any unconsumed or malformed PEM content', async (t) => {
  const write = temporaryFiles(t);
  const brokenKey = '-----BEGIN PRIVATE KEY-----\ninvalid\n-----END PRIVATE KEY-----\n';
  const brokenCert = '-----BEGIN CERTIFICATE-----\ninvalid\n-----END CERTIFICATE-----\n';
  const wrongKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
    .export({ type: 'pkcs8', format: 'pem' });
  const caPath = write('ca.pem', root);
  const certPath = write('client-chain.pem', leaf + root);
  const extraKeyData = Buffer.concat([keyDer, Buffer.from([0, 0])]).toString('base64');
  for (const [name, option, pem] of [
    ['malformed trailing key', 'sslkey', pkcs8 + brokenKey],
    ['trailing key garbage', 'sslkey', pkcs8 + 'other key data'],
    ['two valid keys', 'sslkey', pkcs8 + traditional],
    ['trailing bytes inside the key block', 'sslkey',
      `-----BEGIN PRIVATE KEY-----\n${extraKeyData}\n-----END PRIVATE KEY-----\n`],
    ['truncated key', 'sslkey', pkcs8.split('-----END')[0]],
    ['empty key', 'sslkey', ''],
    ['unexpected PEM in key file', 'sslkey', pkcs8 + root],
    ['malformed trailing CA', 'sslrootcert', root + brokenCert],
    ['trailing CA garbage', 'sslrootcert', root + 'unexpected CA data'],
    ['garbage between CA certificates', 'sslrootcert', root + 'unexpected separator\n' + root],
    ['truncated CA', 'sslrootcert', root.split('-----END')[0]],
    ['unknown trailing CA PEM', 'sslrootcert', root + pkcs8],
    ['malformed trailing client certificate', 'sslcert', leaf + brokenCert],
    ['truncated client certificate', 'sslcert', leaf.split('-----END')[0]],
    ['trailing client certificate garbage', 'sslcert', leaf + 'trailing data'],
    ['mismatched client certificate and key', 'sslkey', wrongKey],
  ]) {
    await t.test(name, () => {
      const options = new URLSearchParams({
        sslmode: 'verify-full', sslrootcert: caPath, sslcert: certPath,
        [option]: write('tested file.pem', pem),
      });
      assertStartupRejection(options, sslError);
    });
  }
});

async function listen(peer, t) {
  const sockets = new Set();
  peer.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  peer.listen(0, '127.0.0.1');
  await once(peer, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise(resolve => peer.close(resolve));
  });
  return peer.address().port;
}

test('pg normalizes encoded SSL without altering credentials or application_name', { timeout: 10_000 }, async (t) => {
  const packets = [];
  const peer = createTcpServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (!packets.length && pending.length >= 8) {
        const length = pending.readUInt32BE(0);
        if (pending.length < length) return;
        packets.push(pending.subarray(0, length));
        pending = pending.subarray(length);
        // PostgreSQL AuthenticationCleartextPassword.
        socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 3]));
      }
      if (packets.length === 1 && pending.length >= 5 && pending.length >= 1 + pending.readUInt32BE(1)) {
        packets.push(pending);
        socket.end();
      }
    });
  });
  const port = await listen(peer, t);
  const database = getDatabase(`postgresql://fixture%2B%40:dummy%40%2B%25%26%20@127.0.0.1:${port}/test?%73sl=false&sslnegotiation=postgres&application_name=fixture%20%2B%20%26%20%25`);
  try {
    await assert.rejects(database.$queryRaw`SELECT 1`);
    assert.equal(packets.length, 2);
    assert.equal(packets[0].readUInt32BE(4), 196608);
    const fields = packets[0].toString('utf8', 8).split('\0');
    const pairs = new Map();
    for (let i = 0; fields[i]; i += 2) pairs.set(fields[i], fields[i + 1]);
    assert.equal(pairs.get('user'), 'fixture+@');
    assert.equal(pairs.get('application_name'), 'fixture + & %');
    assert.equal(packets[1][0], 112);
    assert.equal(packets[1].subarray(5, -1).toString('utf8'), 'dummy@+%& ');
  } finally {
    await disconnectDatabase();
  }
});

test('real pg verifies matching chains, CA trust and hostname over direct TLS', { timeout: 15_000 }, async (t) => {
  const write = temporaryFiles(t);
  const caPath = write('root-bundle.pem', root + rootCertificates[0]);
  const singleCA = write('root.pem', root);
  const foreignCA = write('untrusted-root.pem', rootCertificates[0]);
  const chain = leaf + root;
  const certPath = write('client-chain.pem', chain);
  const headerLength = keyDer[1] < 0x80 ? 2 : 2 + (keyDer[1] & 0x7f);
  const berBody = Buffer.concat([Buffer.from([0x30, 0x80]), keyDer.subarray(headerLength), Buffer.alloc(2)]);
  const berKey = `-----BEGIN PRIVATE KEY-----\n${berBody.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
  for (const [scenario, serverLeaf, clientCA, clientKey, reason] of [
    ['trusted chain with PKCS#8 key', leaf, caPath, pkcs8],
    ['single trusted CA with traditional EC key', leaf, singleCA, traditional],
    ['trusted chain with indefinite-length BER key', leaf, caPath, berKey],
    ['untrusted CA', leaf, foreignCA, pkcs8, /issuer certificate|unable to verify|self.signed/i],
    ['hostname mismatch', wrongHostLeaf, caPath, pkcs8, /altnames|altname|does not match/i],
  ]) {
    await t.test(scenario, async (sub) => {
      let handshake;
      const peer = createTlsServer({
        key: pkcs8, cert: serverLeaf + root, ca: root, requestCert: true,
        rejectUnauthorized: true, ALPNProtocols: ['postgresql'],
      }, (socket) => {
        handshake = { authorized: socket.authorized, protocol: socket.alpnProtocol };
        socket.destroy();
      });
      const port = await listen(peer, sub);
      const query = new URLSearchParams({
        sslmode: 'verify-full', sslnegotiation: 'direct', sslrootcert: clientCA,
        sslcert: certPath, sslkey: write('client-key.pem', clientKey),
      });
      const database = getDatabase(`${urlPrefix}:${port}/test?${query}`);
      try {
        // This fixture completes TLS and deliberately closes before PostgreSQL startup.
        await assert.rejects(database.$queryRaw`SELECT 1`, (error) => {
          if (reason) {
            const cause = error.cause?.meta?.driverAdapterError?.cause;
            assert.equal(cause?.kind, 'TlsConnectionError');
            assert.match(cause.reason, reason);
          }
          return true;
        });
        if (reason) assert.equal(handshake, undefined);
        else assert.deepEqual(handshake, { authorized: true, protocol: 'postgresql' });
      } finally {
        await disconnectDatabase();
      }
    });
  }
});
