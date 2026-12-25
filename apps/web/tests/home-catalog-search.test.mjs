import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function proxy(fetch) {
  const source = await readFile(new URL('../app/api/catalog/search/route.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const imports = {
    'next/server': { NextResponse: Response },
    '../../../../features/homepage/api': { apiUrl: path => new URL(path, 'https://catalog.test') },
  };
  runInNewContext(outputText, { exports, require: name => imports[name], AbortSignal, URLSearchParams, fetch });
  return query => exports.GET({ nextUrl: new URL('https://web.test/api/catalog/search?' + query), signal: new AbortController().signal });
}

test('forwards Persian and English queries to the capped global endpoint', async () => {
  const requests = [];
  const items = [
    { id: 'm', kind: 'movie', title: 'Moon', imageKey: null, year: 2009, imdbScore: 7.8, path: '/catalog/movies/moon' },
    { id: 's', kind: 'series', title: 'Moonlight', imageKey: null, year: null, imdbScore: null, path: '/catalog/series/moonlight' },
  ];
  const get = await proxy(async target => {
    requests.push(target.searchParams.get('q'));
    assert.equal(target.pathname, '/catalog/search');
    assert.equal(target.searchParams.get('scope'), 'global');
    return Response.json({ items });
  });
  for (const q of ['اصغر فرهادی', 'MOON']) {
    assert.deepEqual(await (await get(new URLSearchParams({ q }))).json(), { items });
  }
  assert.deepEqual(requests, ['اصغر فرهادی', 'MOON']);
});

test('empty input skips upstream and empty results stay successful', async () => {
  let calls = 0;
  const get = await proxy(async () => { calls++; return Response.json({ items: [] }); });
  const empty = await get('q=');
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { items: [] });
  assert.equal(calls, 0);
  assert.equal((await get('q=unmatched')).status, 200);
  assert.equal(calls, 1);
});

test('preserves HTTP failures and reports network failures as errors', async () => {
  const failed = await proxy(async () => new Response(null, { status: 503 }));
  const disconnected = await proxy(async () => { throw new TypeError('fetch failed'); });
  assert.equal((await failed('q=moon')).status, 503);
  assert.equal((await disconnected('q=moon')).status, 502);
});
