import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { readPlaybackQuality } from '../../../shared/playback-settings.ts';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

async function load(path, imports, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(await read(path), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  runInNewContext(outputText, { exports, require: name => imports[name], AbortSignal, ...globals });
  return exports;
}

test('movie Watch and both trailer routes use the same player with the correct modes', async () => {
  const imports = {
    'next/navigation': { notFound: () => { throw Error('not found'); } },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
  };
  for (const [file, params, searchParams, expected] of [
    ['movies/[movie]/[playback]', { movie: 'one', playback: 'watch' }, { edition: 'persian_dubbed' }, ['movies', 'one', false]],
    ['movies/[movie]/[playback]', { movie: 'one', playback: 'trailer' }, {}, ['movies', 'one', true]],
    ['series/[series]/trailer', { series: 'two' }, {}, ['series', 'two', true]],
  ]) {
    let args;
    const root = '../../../../../features/series/series-player';
    const page = await load('app/(website)/' + file + '/page.tsx', {
      ...imports, [root]: { SeriesPlayer: 'shared player' },
      [root + '-data']: { loadTitlePlayer: (...values) => { args = values; return { id: 'item' }; } },
    });
    const element = await page.default({ params, searchParams });
    assert.deepEqual(args, expected);
    assert.equal(element.type, 'shared player');
    assert.equal(element.props.edition, searchParams.edition);
  }
});

test('episode navigation selects the exact item and carries its edition to other episodes', async () => {
  const route = '/catalog/series/show/seasons/season-1';
  const episodes = ['first', 'second', 'third'].map((id, i) => ({
    id, title: id, episodeNumber: i + 1, runtimeMinutes: 45, path: route + '/episodes/' + id,
  }));
  const data = await load('features/series/series-player-data.ts', {
    'next/navigation': {
      notFound: () => { throw Error('not found'); },
      redirect: path => { throw Error('unexpected redirect: ' + path); },
    },
    '../homepage/api': { apiUrl: path => path },
    '../../../../shared/playback-settings': { readPlaybackQuality },
  }, {
    fetch: async path => {
      if (path === route) return Response.json({ seasonNumber: 1, episodes });
      if (path === route + '/episodes/second') return Response.json({ id: 'second' });
      if (path === '/catalog/series/show') return Response.json({ id: 'show', title: 'The Show', hasTrailer: false });
      if (path === '/playback-settings') return Response.json({ movies: 1080, series: 720 });
      return new Response(null, { status: 404 });
    },
  });
  const context = await data.loadEpisodePlayer('show', 'season-1', 'second', 'original_fa_burned');
  assert.equal(context.id, 'second');
  assert.equal(context.defaultQuality, 720);
  assert.equal(context.season.number, 1);
  assert.equal(context.backHref, '/series/show?season=season-1#episode-second');
  assert.deepEqual(Array.from(context.season.episodes, item => item.href),
    episodes.map(item => item.path.slice('/catalog'.length) + '?edition=original_fa_burned'));
  await assert.rejects(data.loadTitlePlayer('series', 'show', true), /not found/);
});

test('movie playback receives the saved default and falls back when it is unavailable', async () => {
  let settings = { movies: 1080, series: 480 };
  const data = await load('features/series/series-player-data.ts', {
    '../homepage/api': { apiUrl: path => path },
    '../../../../shared/playback-settings': { readPlaybackQuality },
  }, {
    fetch: async path => path === '/playback-settings' ? Response.json(settings)
      : Response.json({ id: 'movie', title: 'Movie', hasTrailer: true }),
  });
  const { preferredRendition } = await load('features/series/player-source.ts', {});
  const options = [{ label: 480, level: 0 }, { label: 1080, level: 1 }];
  const context = await data.loadTitlePlayer('movies', 'movie', false);
  assert.equal(context.defaultQuality, 1080);
  assert.equal(preferredRendition(options, context.defaultQuality), options[1]);
  assert.equal(preferredRendition(options, 720), undefined);
  settings = { movies: 2160, series: 480 };
  assert.equal((await data.loadTitlePlayer('movies', 'movie', false)).defaultQuality, null);
  assert.equal((await data.loadTitlePlayer('movies', 'movie', true)).defaultQuality, null);
});

test('missing files, invalid delivery metadata and upstream failures have distinct playback states', async () => {
  const id = '4b68a829-8a13-4153-8db0-29434a509848';
  const editionId = '99a35585-41e0-40e9-b0da-4829cdd0eef7';
  const releaseId = 'b437cc0d-46c9-4186-8a63-d41018c3516d';
  const path = `/media/${id}/editions/${editionId}/releases/${releaseId}/hls/master.m3u8`;
  const edition = 'original_fa_burned';
  let upstream;
  const calls = [];
  const { loadSource } = await load('features/series/player-source.ts', {}, {
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/activity/watch')) return Response.json({ id: 'invalid session id' });
      return upstream();
    },
  });
  const context = { id, title: 'Title', subtitle: '', backHref: '/movies/title', trailer: false };
  const signal = new AbortController().signal;
  const resolve = (trailer = false) => loadSource({ ...context, trailer }, edition, signal);

  for (const [status, issue] of [[404, 'missing'], [401, 'sign-in'], [403, 'subscription'], [503, 'unreachable']]) {
    upstream = () => new Response(null, { status });
    assert.equal((await resolve()).issue, issue);
  }
  upstream = () => Response.json({ editions: [{ edition, masterUrl: null }] });
  assert.equal((await resolve()).issue, 'missing');
  for (const masterUrl of ['https://untrusted.example' + path, path.replace(id, editionId), path.replace(releaseId, 'bad-id')]) {
    upstream = () => Response.json({ editions: [{ edition, masterUrl }] });
    assert.equal((await resolve()).issue, 'invalid');
  }
  upstream = () => Response.json({ editions: [null] });
  assert.equal((await resolve()).issue, 'invalid');
  upstream = () => Response.json({ editions: [{ edition, masterUrl: path }] });
  const valid = await resolve();
  assert.equal(valid.source.url, '/api/viewer/movie-details' + path);
  assert.equal(valid.source.edition, edition);
  assert.equal(valid.source.watch, undefined);
  assert.equal(calls.filter(call => call.url.endsWith('/activity/watch')).length, 1);

  upstream = () => new Response(null, { status: 404 });
  assert.equal((await resolve(true)).issue, 'missing');
  upstream = () => new Response(null, { headers: { 'Content-Type': 'text/html' } });
  assert.equal((await resolve(true)).issue, 'invalid');
  upstream = () => new Response(null, { status: 206, headers: { 'Content-Type': 'video/mp4' } });
  assert.equal((await resolve(true)).source.format, 'mp4');
  assert.equal(calls.at(-1).options.headers.Range, 'bytes=0-0');
});
