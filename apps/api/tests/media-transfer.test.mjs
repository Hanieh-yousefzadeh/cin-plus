import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { streamMedia } from '../src/media/delivery-files.ts';

test('an expired revalidation cannot write bytes while a fresh decision is pending', { timeout: 3000 }, async t => {
  let clock = 100;
  let checks = 0;
  const expired = Promise.withResolvers();
  const fresh = Promise.withResolvers();
  const refreshing = Promise.withResolvers();
  const writes = [];
  const firstWrite = Promise.withResolvers();
  const server = createServer(async (request, response) => {
    response.req = request;
    const write = response.write.bind(response);
    response.write = chunk => {
      writes.push(chunk.toString());
      firstWrite.resolve();
      return write(chunk);
    };
    const stream = () => Readable.from((async function* () {
      yield Buffer.from('first');
      await firstWrite.promise;
      clock += 251;
      yield Buffer.from('second');
    })());
    try {
      await streamMedia(response, { stream }, async () => {
        checks++;
        if (checks === 1) return { nowUs: 0n, untilUs: null };
        if (checks === 2) {
          clock += 20;
          return expired.promise;
        }
        refreshing.resolve();
        return fresh.promise;
      }, () => {}, undefined, () => clock);
    } catch {
      response.destroy();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const request = fetch('http://127.0.0.1:' + server.address().port, { signal: AbortSignal.timeout(2500) });
  const response = await request;
  expired.resolve({ nowUs: 0n, untilUs: 15_000n });
  await refreshing.promise;
  assert.deepEqual(writes, ['first']);
  assert.equal(checks, 3);
  fresh.resolve({ nowUs: 0n, untilUs: null });
  assert.equal(await response.text(), 'firstsecond');
});

test('aborted streams never report a completed transfer', async t => {
  const clean = Promise.withResolvers();
  const controller = new AbortController();
  const server = createServer(async (request, response) => {
    response.req = request;
    const stream = () => Readable.from((async function* () {
      yield Buffer.from('partial');
      if (!controller.signal.aborted) {
        await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
      }
      throw new Error('transfer interrupted');
    })());
    try {
      clean.resolve(await streamMedia(response, { stream }, async () => ({ nowUs: 0n, untilUs: null }), () => {}));
    } catch (error) { clean.reject(error); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { controller.abort(); server.closeAllConnections(); server.close(); });
  const result = await fetch('http://127.0.0.1:' + server.address().port, { signal: AbortSignal.timeout(2500) });
  controller.abort();
  await assert.rejects(result.text());
  assert.equal(await clean.promise, undefined);
});

test('repeated stale authorization fails before a response body is written', async () => {
  const response = new PassThrough();
  response.req = { method: 'GET' };
  let clock = 100;
  let checks = 0;
  await assert.rejects(streamMedia(response, { stream: () => Readable.from(['payload']) }, async () => {
    checks++;
    clock += 20;
    return { nowUs: 0n, untilUs: 15_000n };
  }, () => assert.fail('prepared an unauthorized response'), undefined, () => clock), { status: 503 });
  assert.equal(checks, 3);
  assert.equal(response.read(), null);
});
