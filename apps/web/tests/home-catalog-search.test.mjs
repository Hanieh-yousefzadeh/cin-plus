import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { catalogDisplayTitle } from '../features/catalog/display-title.ts';

test('catalog labels resolve spacing entities and keep the order of other numbered titles', () => {
  assert.equal(catalogDisplayTitle('3 Body Problem'), 'Body Problem 3');
  assert.equal(catalogDisplayTitle('3&#x20;Body&#32;Problem'), 'Body Problem 3');
  assert.equal(catalogDisplayTitle('Iron Man 2'), 'Iron Man 2');
  assert.equal(catalogDisplayTitle('F1 The Movie'), 'F1 The Movie');
});

test('global dropdown shows people before titles with credited role labels', async () => {
  const source = await readFile(new URL('../components/home-catalog-search.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: () => ({}) });
  const { searchPersonRoleLabel } = exports;
  assert.equal(searchPersonRoleLabel(['actor']), 'بازیگر');
  assert.equal(searchPersonRoleLabel(['director']), 'کارگردان');
  assert.equal(searchPersonRoleLabel(['actor', 'director']), 'بازیگر و کارگردان');
  assert.equal(searchPersonRoleLabel(undefined), '');
  const list = source.slice(source.indexOf('<ul role="listbox"'));
  assert.match(list, /people\.map[\s\S]*searchPersonRoleLabel\(person\.roles\)[\s\S]*items\.map/);
});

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

test('progressive Persian queries preserve every code point through the global proxy', async () => {
  const original = 'عنْك‌بوتي';
  const characters = [...original];
  const queries = characters.slice(1).map((_, index) => characters.slice(0, index + 2).join(''));
  const passed = [];
  const get = await proxy(async target => {
    assert.equal(target.searchParams.get('scope'), 'global');
    passed.push(target.searchParams.get('q'));
    return Response.json({ items: [], people: [] });
  });
  for (const q of queries) assert.equal((await get(new URLSearchParams({ q }))).status, 200);
  assert.deepEqual(passed, queries);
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
