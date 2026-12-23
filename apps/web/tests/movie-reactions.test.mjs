import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../features/movies/movie-interactions.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});

// Render the controller with a minimal hook harness and capture the props sent to its view.
function controller(t, fetch) {
  let cursor = 0;
  const slots = [];
  const effects = [];
  const cleanup = () => {
    for (const slot of slots) slot?.cleanup?.();
    slots.length = 0;
  };
  t.after(cleanup);
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
      }];
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(effect, dependencies) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || dependencies.some((value, i) => value !== previous.dependencies[i])) {
        effects.push(() => {
          previous?.cleanup?.();
          slots[index] = { dependencies, cleanup: effect() };
        });
      }
    },
  };
  const imports = {
    react,
    'react/jsx-runtime': { jsx: (_component, props) => props },
    './movie-detail-view': { MovieDetailView: () => null },
  };
  const exports = {};
  runInNewContext(outputText, {
    exports, require: name => imports[name], AbortController, fetch, setTimeout: () => 0, clearTimeout,
  });
  const render = () => {
    cursor = 0;
    const view = exports.MovieInteractions({ id: 'movie-id' });
    effects.splice(0).forEach(effect => effect());
    return view;
  };
  const settle = async () => { await setImmediate(); return render(); };
  return { render, settle, reload: () => { cleanup(); render(); return settle(); } };
}

function fixture({ signedIn = true, selection = null, sessionGate } = {}) {
  let failWrite = false;
  let failRefresh = false;
  const writes = [];
  async function fetch(path, { method }) {
    const counts = { contentLikeCount: Number(selection === 'like'), contentDislikeCount: Number(selection === 'dislike') };
    if (path.endsWith('/me/favorites?limit=100')) {
      await sessionGate;
      return signedIn ? Response.json({ items: [], nextCursor: null }) : new Response(null, { status: 401 });
    }
    if (path.endsWith('/interactions/me')) return failRefresh
      ? new Response(null, { status: 503 }) : Response.json({ ...counts, viewerReaction: selection });
    if (path.endsWith('/interactions')) return Response.json(counts);
    if (path.endsWith('/comments')) return Response.json({ items: [], nextCursor: null });
    if (path.includes('/media/')) return Response.json({ editions: [] });
    if (path.endsWith('/auth/logout')) {
      signedIn = false;
      return Response.json({});
    }
    const reaction = path.split('/').at(-1);
    assert.ok(signedIn && ['like', 'dislike'].includes(reaction));
    writes.push([method, reaction]);
    if (failWrite) return new Response(null, { status: 503 });
    if (method === 'PUT') selection = reaction;
    else if (selection === reaction) selection = null;
    return new Response(null, { status: 204 });
  }
  return { fetch, writes, failWrite: value => { failWrite = value; }, failRefresh: value => { failRefresh = value; } };
}

function check(view, { likes, dislikes, selected = null }) {
  assert.equal(view.likes, likes);
  assert.equal(view.dislikes, dislikes);
  assert.equal(view.likedHere, selected === 'like');
  assert.equal(view.dislikedHere, selected === 'dislike');
}

test('waits for session detection, then opens action-specific dialogs for guests', async t => {
  const gate = Promise.withResolvers();
  const server = fixture({ signedIn: false, sessionGate: gate.promise });
  const movie = controller(t, server.fetch);
  let view = movie.render();
  assert.equal(view.reactionDisabled, true);
  view.like();
  view.dislike();
  assert.equal(movie.render().modal, null);
  gate.resolve();
  view = await movie.settle();
  assert.equal(view.reactionDisabled, false);
  check(view, { likes: 0, dislikes: 0 });
  view.like();
  view = movie.render();
  assert.equal(view.modal, 'login');
  assert.equal(view.authReason, 'like');
  view.closeModal();
  view.dislike();
  view = movie.render();
  assert.equal(view.modal, 'login');
  assert.equal(view.authReason, 'dislike');
  assert.deepEqual(server.writes, []);
});

test('restores, switches and removes both reactions while suppressing duplicate clicks', async t => {
  const server = fixture({ selection: 'dislike' });
  const movie = controller(t, server.fetch);
  let view = await movie.reload();
  check(view, { likes: 0, dislikes: 1, selected: 'dislike' });
  view.like();
  view.like();
  assert.equal(movie.render().reactionDisabled, true);
  view = await movie.settle();
  assert.deepEqual(server.writes, [['PUT', 'like']]);
  check(view, { likes: 1, dislikes: 0, selected: 'like' });
  view.dislike();
  view = await movie.settle();
  check(view, { likes: 0, dislikes: 1, selected: 'dislike' });
  view = await movie.reload();
  check(view, { likes: 0, dislikes: 1, selected: 'dislike' });
  view.dislike();
  view = await movie.settle();
  check(view, { likes: 0, dislikes: 0 });
  view.like();
  view = await movie.settle();
  view.like();
  view = await movie.settle();
  check(view, { likes: 0, dislikes: 0 });
  assert.deepEqual(server.writes, [
    ['PUT', 'like'], ['PUT', 'dislike'], ['DELETE', 'dislike'], ['PUT', 'like'], ['DELETE', 'like'],
  ]);
});

test('preserves confirmed state on errors and refreshes before writing again', async t => {
  const server = fixture({ selection: 'like' });
  const movie = controller(t, server.fetch);
  let view = await movie.reload();
  server.failWrite(true);
  view.dislike();
  view = await movie.settle();
  check(view, { likes: 1, dislikes: 0, selected: 'like' });
  assert.equal(view.notice.kind, 'error');
  server.failWrite(false);
  view.dislike();
  view = await movie.settle();
  assert.equal(server.writes.length, 1);
  server.failRefresh(true);
  view.dislike();
  view = await movie.settle();
  check(view, { likes: 1, dislikes: 0, selected: 'like' });
  server.failRefresh(false);
  view.dislike();
  view = await movie.settle();
  check(view, { likes: 0, dislikes: 1, selected: 'dislike' });
  assert.equal(server.writes.length, 2);
  view.logout();
  view = movie.render();
  assert.equal(view.signedIn, false);
  assert.equal(view.dislikedHere, false);
  await movie.settle();
});
