import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

async function loadGenreRoutes() {
  const exports = {};
  const { outputText } = ts.transpileModule(await read('features/catalog/catalog-genres.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  runInNewContext(outputText, { exports, URLSearchParams });
  return exports;
}

test('both headers retain the same nine genres and link the ranking destinations', async () => {
  const menu = await read('components/catalog-mega-menu.tsx');
  const { catalogGenres } = await loadGenreRoutes();
  const genres = Array.from(catalogGenres, ([, label]) => label);
  assert.match(menu, /catalogGenres\.map/);
  assert.match(await read('features/catalog/catalog-destination.tsx'), /catalogGenres\.find/);
  assert.deepEqual(genres, ['درام', 'کمدی', 'عاشقانه', 'اکشن', 'جنایی', 'ترسناک', 'هیجان‌انگیز', 'علمی‌تخیلی', 'انیمیشن']);
  assert.match(menu, /route \+ '\/genre\/' \+ slug/);
  for (const [section, kind] of [['movies', 'movie'], ['series', 'series']]) {
    for (const [path, mode] of [['genre/[genre]', 'genre'], ['top-250', 'imdb'], ['most-popular', 'popular']]) {
      assert.match(await read('app/(website)/' + section + '/' + path + '/page.tsx'),
        new RegExp('kind="' + kind + '" mode="' + mode + '"'));
    }
  }
});

test('detail genre links use canonical shortcuts and preserve exact IDs for other genres', async () => {
  const { catalogGenreHref, catalogGenres } = await loadGenreRoutes();
  const extraGenre = { id: '00b6f549-54a9-4add-85d8-033da297a811', name: 'مستند' };
  for (const pathname of ['/movies', '/series']) {
    for (const [slug, name] of catalogGenres) {
      assert.equal(catalogGenreHref(pathname, { id: extraGenre.id, name }), pathname + '/genre/' + slug);
    }
    assert.equal(catalogGenreHref(pathname, extraGenre), pathname + '?genre=' + extraGenre.id);
  }
});

test('shared catalog renders and removes destination chips and preserves global order and filters on page two', async () => {
  const jsx = (type, props) => ({ type, props });
  const imports = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '../../components/home-icon': { HomeIcon: 'HomeIcon' },
    '../homepage/api': { apiUrl: path => new URL(path, 'https://catalog.test') },
    './movie-order': { moviePageSize: 24 },
    './movie-card': { westernDigits: value => value, MovieCard: 'MovieCard' },
    './catalog-pagination': { CatalogPagination: 'CatalogPagination' },
    './year-range-filter': { MovieFiltersForm: 'MovieFiltersForm', YearRangeFilter: 'YearRangeFilter' },
    'next/headers': { headers: async () => new Headers() },
    'next/link': { default: 'Link' },
  };
  const exports = {};
  const code = ts.transpileModule(await read('features/catalog/movies.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls = [];
  let responseMode = 'populated';
  const mediaVariants = ['original', 'persian_dubbed', 'original_fa_burned'];
  const fixtureItems = mediaVariants.map((edition, index) => ({
    id: 'item-' + index, title: edition, country: [], ageRating: null, language: ['en'], year: 2020, genres: [],
  }));
  const originalDownloadOnly = { ...fixtureItems[0], id: 'item-3' };
  runInNewContext(code, {
    exports, URLSearchParams, AbortSignal, require: name => imports[name],
    fetch: async url => {
      calls.push(url.searchParams.toString());
      if (responseMode === 'media-editions') {
        const path = url.pathname;
        if (path === '/catalog/items') {
          const type = url.searchParams.get('type') === 'series' ? 'series' : 'movies';
          const items = [...fixtureItems, originalDownloadOnly].map(item => ({ ...item, path: `/catalog/${type}/${item.id}` }));
          return Response.json({ items, total: items.length });
        }
        if (path.startsWith('/media/')) {
          const id = path.split('/').at(-1);
          const index = Number(id.split('-').at(-1));
          return Response.json({ editions: [{
            edition: mediaVariants[index] ?? 'original',
            masterUrl: index === 3 ? null : `/media/${id}/editions/edition/releases/release/hls/master.m3u8`,
          }] });
        }
        if (path.endsWith('/seasons/season-1')) {
          const id = path.split('/')[3];
          return Response.json({ episodes: [{ id: id.replace('item', 'episode') }] });
        }
        return Response.json({ seasons: [{ path: path + '/seasons/season-1' }] });
      }
      if (responseMode === 'empty') return Response.json({ items: [], total: 0 });
      if (responseMode === 'http-error') return new Response(null, { status: 503 });
      if (responseMode === 'network-error') throw new TypeError('fetch failed');
      const offset = Number(url.searchParams.get('offset'));
      const items = Array.from({ length: 130 }, (_, index) => ({
        id: String(130 - index), title: 'Drama ' + index, country: index % 2 ? ['gb'] : ['us'],
        ageRating: 'pg', language: ['en'], year: 2020, imdbScore: 8,
        genres: [{ id: 'drama', name: 'درام' }],
      }));
      const filtered = url.searchParams.has('facets') && url.searchParams.has('country')
        ? items.filter(item => item.country.includes(url.searchParams.get('country'))) : items;
      return Response.json({ items: filtered.slice(offset, offset + Number(url.searchParams.get('limit'))), total: filtered.length,
        facets: { countries: ['gb', 'us'], ageRatings: ['pg'], genres: items[0].genres, yearMin: 1901, yearMax: 2034 } });
    },
  });
  function find(node, type) {
    if (Array.isArray(node)) return node.flatMap(child => find(child, type));
    if (!node?.props) return [];
    return [...(node.type === type ? [node.props] : []), ...find(node.props.children, type)];
  }
  for (const page of [1, 2, 6]) {
    const view = await exports.Movies({ query: { page: String(page) } });
    const [pagination] = find(view, 'CatalogPagination');
    assert.equal(pagination.pages, 6);
    const [range] = find(view, 'YearRangeFilter');
    assert.equal(range.firstBuildYear, 1901);
    assert.equal(range.lastBuildYear, 2034);
    assert.equal(pagination.page, page);
    const ids = find(view, 'MovieCard').map(card => card.movie.id);
    const offset = (page - 1) * 24;
    assert.deepEqual(ids, Array.from({ length: Math.min(24, 130 - offset) }, (_, index) => String(130 - offset - index)));
  }
  for (const pathname of ['/movies', '/series']) {
    for (const [mode, suffix, caption] of [['genre', '/genre/drama', 'درام'], ['imdb', '/top-250', '۲۵۰ برتر'],
      ['popular', '/most-popular', 'پرطرفدارترین']]) {
      calls.length = 0;
      const path = pathname + suffix;
      const constraint = { mode, path, caption, ...(mode === 'genre' ? { genre: 'درام' } : {}) };
      const view = await exports.Movies({ pathname, query: { country: 'gb', q: 'Drama', page: '2' }, constraint });
      const [form] = find(view, 'MovieFiltersForm');
      const [remove] = find(form.appliedChips, 'Link');
      assert.match(remove['aria-label'], new RegExp(caption));
      assert.equal(remove.href, pathname + '?country=gb&q=Drama');
      assert.equal(form.destinationPath, path);
      const [paging] = find(view, 'CatalogPagination');
      assert.equal(paging.page, 2);
      assert.equal(paging.href(3), path + '?country=gb&q=Drama&page=3');
      const cards = find(view, 'MovieCard');
      assert.equal(cards.length, 24);
      assert.equal(cards[0].movie.id, '81');
      assert.equal(cards[0].imdbScore, mode === 'imdb' ? 8 : null);
      const destinationCalls = calls.map(query => new URLSearchParams(query)).filter(params => params.has('ranking') || params.has('genreSlug'));
      assert.deepEqual(destinationCalls.map(params => params.get('offset')), mode === 'genre' ? ['24'] : ['0', '100']);
      assert.ok(destinationCalls.every(params => params.get('type') === (pathname === '/series' ? 'series' : 'movie')));
      assert.ok(destinationCalls.every(params => mode === 'genre' ? params.get('genreSlug') === 'drama' : params.get('ranking') === mode));
    }
  }
  for (const pathname of ['/movies', '/series']) {
    const path = pathname + '/most-popular';
    const constraint = { mode: 'popular', path, caption: 'پرطرفدارترین' };
    for (responseMode of ['empty', 'http-error', 'network-error']) {
      const view = await exports.Movies({ query: {}, pathname, constraint });
      const messages = find(view, 'p');
      const empty = messages.find(message => message.role === 'status');
      const error = messages.find(message => message.role === 'alert');
      assert.equal(find(view, 'MovieCard').length, 0);
      if (responseMode === 'empty') {
        assert.equal(empty?.children, 'محتوایی یافت نشد');
        assert.equal(error, undefined);
      } else {
        assert.equal(empty, undefined);
        const retry = error?.children.find(node => node?.props?.href === path);
        assert.equal(retry?.props.children, 'تلاش دوباره');
      }
    }
  }
  responseMode = 'media-editions';
  for (const pathname of ['/movies', '/series']) {
    for (const [index, edition] of mediaVariants.entries()) {
      const view = await exports.Movies({ query: { edition }, pathname });
      const [dropdown] = find(view, 'select').filter(select => select.name === 'edition');
      assert.deepEqual(Array.from(find(dropdown.children, 'option'), option => [option.value, option.children]), [
        ['', 'زبان/زیرنویس'], ['persian_dubbed', 'دوبله فارسی'], ['original_fa_burned', 'زیرنویس فارسی'], ['original', 'زبان اصلی'],
      ]);
      assert.deepEqual(find(view, 'MovieCard').map(card => card.movie.id), ['item-' + index]);
      if (edition === 'original') {
        const [form] = find(view, 'MovieFiltersForm');
        assert.match(find(form.appliedChips, 'Link')[0]['aria-label'], /زبان اصلی/);
      }
    }
  }
});

test('published collections preserve member order and 18-item pagination', async () => {
  const jsx = (type, props) => ({ type, props });
  const imports = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'next/navigation': { notFound: () => { throw new Error('not found'); } },
    '../homepage/api': { apiUrl: path => new URL(path, 'https://catalog.test') },
    '../catalog/catalog-pagination': { CatalogPagination: 'pagination' },
    '../catalog/movie-card': { MovieCard: 'card' },
  };
  const exports = {};
  const code = ts.transpileModule(await read('features/collections/public-collection.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls = [];
  let responseMode = 'populated';
  runInNewContext(code, {
    exports, AbortSignal, require: name => imports[name],
    fetch: async url => {
      calls.push(url.pathname + url.search);
      if (url.pathname.endsWith('/missing')) return new Response(null, { status: 404 });
      return Response.json({ collection: { title: 'Published collection' },
        items: [{ id: 'z' }, { id: 'a' }], total: 20 });
    },
  });
  const view = await exports.PublicCollection({ slug: 'new-collection', searchParams: Promise.resolve({ page: '2' }) });
  const [heading, grid, pagination] = view.props.children;
  assert.equal(heading.props.children[0].props.children, 'Published collection');
  assert.equal(grid.props.children.map(card => card.props.movie.id).join(','), 'z,a');
  assert.equal(pagination.props.href(2), '/collections/new-collection?page=2');
  assert.equal(calls[0], '/catalog/collections/new-collection?limit=18&offset=18');
  await assert.rejects(exports.PublicCollection({ slug: 'missing', searchParams: Promise.resolve({}) }), /not found/);
  const links = await read('features/movies/movie-details.tsx');
  assert.match(links, /collections\.map\(entry =>\s*<Link/);
});

const { outputText } = ts.transpileModule(await read('features/movies/movie-downloads.tsx'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});

function downloadHandler(browser, fetch) {
  const jsx = (type, props) => ({ type, props });
  const imports = {
    react: { useState: initial => [initial, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@iconify/react': { Icon: () => null },
  };
  const exports = {};
  runInNewContext(outputText, { exports, require: name => imports[name], window: browser, fetch, DOMException, AbortSignal, setTimeout });
  const tree = exports.MovieDownloads({
    editions: [{ edition: 'persian_dubbed', downloads: [
      { quality: 720, sizeBytes: '3', url: '/media/item/editions/edition/releases/release/downloads/720/revision/video.mp4' },
    ] }], error: false, gate: null, episode: true,
  });
  function find(node, name) {
    if (Array.isArray(node)) return node.map(child => find(child, name)).find(Boolean);
    if (!node?.props) return undefined;
    if (node.type === name) return node;
    if (typeof node.type === 'function') return find(node.type(node.props), name);
    return find(node.props.children, name);
  }
  return find(tree, 'a').props.onClick;
}

test('verified download acknowledges exact bytes only after the file closes', async () => {
  const actions = [];
  const browser = { showSaveFilePicker: async () => ({
    createWritable: async () => ({
      write: async chunk => { actions.push('write:' + chunk.byteLength); },
      close: async () => { actions.push('close'); },
      abort: async () => { actions.push('abort'); },
    }),
  }) };
  const handler = downloadHandler(browser, async (url, options) => {
    if (options.method === 'POST') {
      actions.push('acknowledge');
      assert.match(url, /\/activity\/download$/);
      assert.deepEqual(JSON.parse(options.body), { id: 'receipt', amount: '3' });
      return new Response(null, { status: 204 });
    }
    assert.equal(options.headers['X-CIN-Verified-Download'], '1');
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'X-CIN-Download-Activity': 'receipt' } });
  });
  await handler({ preventDefault: () => actions.push('intercept') });
  assert.deepEqual(actions, ['intercept', 'write:3', 'close', 'acknowledge']);
});

test('unsupported, canceled, partial and failed saves send no acknowledgment', async () => {
  for (const scenario of ['unsupported', 'canceled', 'partial', 'close-failed']) {
    const actions = [];
    const picker = async () => {
      if (scenario === 'canceled') throw new DOMException('Canceled', 'AbortError');
      return { createWritable: async () => ({
        write: async () => actions.push('write'),
        close: async () => { throw new Error('Disk full'); },
        abort: async () => actions.push('abort'),
      }) };
    };
    const handler = downloadHandler(scenario === 'unsupported' ? {} : { showSaveFilePicker: picker }, async (_, options) => {
      actions.push(options.method === 'POST' ? 'acknowledge' : 'fetch');
      return new Response(new Uint8Array(scenario === 'partial' ? [1] : [1, 2, 3]),
        { headers: { 'X-CIN-Download-Activity': 'receipt' } });
    });
    await handler({ preventDefault: () => actions.push('intercept') });
    assert.deepEqual(actions, scenario === 'unsupported' ? [] : scenario === 'canceled' ? ['intercept']
      : ['intercept', 'fetch', 'write', 'abort']);
  }
});
