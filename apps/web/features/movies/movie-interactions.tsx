'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MovieDetailView, type Comments, type Edition, type Modal, type MovieInteractionsProps, type Notice } from './movie-detail-view';
import type { AuthReason } from './movie-auth-dialog';
import type { MediaGate } from './movie-downloads';

type Reaction = 'like' | 'dislike';
type ReactionCounts = { contentLikeCount: number; contentDislikeCount: number };
type ViewerReactions = ReactionCounts & { viewerReaction: Reaction | null };
const api = '/api/viewer/movie-details';
const errorText = 'درخواست انجام نشد. دوباره تلاش کنید.';
class RequestError extends Error {
  constructor(readonly status: number) { super('Movie request failed.'); }
}

async function request<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(api + path, { method, signal, cache: 'no-store',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!response.ok) throw new RequestError(response.status);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

async function favoriteStatus(id: string, signal?: AbortSignal): Promise<boolean> {
  let after: string | null = null;
  do {
    const page: { items: { id: string }[]; nextCursor: string | null } = await request(
      '/me/favorites?limit=100' + (after ? '&after=' + encodeURIComponent(after) : ''), 'GET', undefined, signal,
    );
    if (page.items.some(item => item.id === id)) return true;
    after = page.nextCursor;
  } while (after);
  return false;
}

async function loadMedia(id: string, signal?: AbortSignal): Promise<{ editions: Edition[]; gate: MediaGate }> {
  try {
    const data = await request<{ editions: Edition[] }>('/media/' + id, 'GET', undefined, signal);
    return { editions: data.editions.filter(edition => ['persian_dubbed', 'original_fa_burned'].includes(edition.edition)
      && (edition.masterUrl || edition.downloads.length > 0)), gate: null };
  } catch (error) {
    if (error instanceof RequestError) {
      if (error.status === 404) return { editions: [], gate: null };
      if (error.status === 401) return { editions: [], gate: 'sign-in' };
      if (error.status === 403) return { editions: [], gate: 'subscription' };
    }
    throw error;
  }
}

export function MovieInteractions(props: MovieInteractionsProps) {
  const { id } = props;
  const item = '/catalog/items/' + id;
  const [modal, setModal] = useState<Modal | null>(null);
  const [authReason, setAuthReason] = useState<AuthReason>('comment');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [favorite, setFavorite] = useState<boolean | null>(null);
  const [counts, setCounts] = useState<ReactionCounts | null>(null);
  const [viewerReaction, setViewerReaction] = useState<Reaction | null>(null);
  const [reactionReady, setReactionReady] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [media, setMedia] = useState<Edition[] | null>(null);
  const [mediaError, setMediaError] = useState(false);
  const [mediaGate, setMediaGate] = useState<MediaGate>(null);
  const [playback, setPlayback] = useState<string | null>(null);
  const [variant, setVariant] = useState<string | null>(null);
  const [qualities, setQualities] = useState<{ quality: number; url: string }[]>([]);
  const [comments, setComments] = useState<Comments | null>(null);
  const [commentError, setCommentError] = useState(false);
  const [commentLoading, setCommentLoading] = useState(false);
  const [formError, setFormError] = useState('');
  const [videoError, setVideoError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const initial = useRef<AbortController | null>(null);
  const initialViewer = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    initial.current = controller;
    const { signal } = controller;
    const viewer = new AbortController();
    initialViewer.current = viewer;
    const viewerSignal = viewer.signal;
    void (async () => {
      const favorite = await favoriteStatus(id, viewerSignal).catch(() => null);
      if (viewerSignal.aborted) return;
      if (favorite !== null) {
        try {
          const result = await request<ViewerReactions>(item + '/interactions/me', 'GET', undefined, viewerSignal);
          if (viewerSignal.aborted) return;
          setCounts({ contentLikeCount: result.contentLikeCount, contentDislikeCount: result.contentDislikeCount });
          setViewerReaction(result.viewerReaction);
          setReactionReady(true);
          setFavorite(favorite);
          setSignedIn(true);
          return;
        } catch (error) {
          if (viewerSignal.aborted) return;
          if (!(error instanceof RequestError && error.status === 401)) {
            setFavorite(favorite);
            setSignedIn(true);
            setNotice({ text: errorText, kind: 'error' });
          }
        }
      }
      setSignedIn(current => current ?? false);
      const result = await request<ReactionCounts>(item + '/interactions', 'GET', undefined, viewerSignal).catch(() => null);
      if (!viewerSignal.aborted) setCounts(current => current ?? result);
    })();
    void loadMedia(id, signal).then(value => { if (!signal.aborted) { setMedia(value.editions); setMediaGate(value.gate); } })
      .catch(() => { if (!signal.aborted) setMediaError(true); });
    void request<Comments>(item + '/comments', 'GET', undefined, signal)
      .then(value => { if (!signal.aborted) setComments(value); }).catch(() => { if (!signal.aborted) setCommentError(true); });
    return () => { controller.abort(); viewer.abort(); pending.current?.abort(); };
  }, [id, item]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!playback) return;
    const controller = new AbortController();
    void fetch(playback, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const variants = (await response.text()).split(/\r?\n/).flatMap(line => {
        const url = line.trim();
        if (!url.startsWith(api + '/media/')) return [];
        const match = url.match(/\/hls\/(480|720|1080)\/[^/]+\/stream\.m3u8$/);
        return match ? [{ quality: Number(match[1]), url }] : [];
      });
      if (!controller.signal.aborted) setQualities(variants);
    }).catch(() => {});
    return () => controller.abort();
  }, [playback]);

  function open(next: Modal, reason?: AuthReason) {
    setFormError('');
    setVideoError(false);
    if (reason) setAuthReason(reason);
    setModal(next);
  }

  function clearSession() {
    setSignedIn(false);
    setFavorite(null);
    setViewerReaction(null);
    setReactionReady(false);
    setPlayback(null);
    setMedia(null);
    setMediaGate(null);
  }

  async function run(task: (signal: AbortSignal) => Promise<void>, action?: AuthReason | 'login') {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFormError('');
    try {
      await task(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (action === 'login') setFormError(error instanceof RequestError && [400, 401].includes(error.status)
        ? 'اطلاعات ورود معتبر نیست.' : errorText);
      else if (error instanceof RequestError && error.status === 401 && action) { clearSession(); open('login', action); }
      else setNotice({ text: errorText, kind: 'error' });
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }

  function toggleFavorite() {
    if (!signedIn) { open('login', 'favorite'); return; }
    void run(async signal => {
      const add = !favorite;
      await request('/me/favorites/' + id, add ? 'PUT' : 'DELETE', undefined, signal);
      if (signal.aborted) return;
      setFavorite(add);
      setNotice(add ? { text: 'به لیست علاقه مندی اضافه شد', kind: 'success' }
        : { text: 'از لیست علاقه مندی حذف شد', kind: 'removed' });
    }, 'favorite');
  }

  async function refreshReactions(signal: AbortSignal) {
    const result = await request<ViewerReactions>(item + '/interactions/me', 'GET', undefined, signal);
    if (signal.aborted) return;
    const { contentLikeCount, contentDislikeCount, viewerReaction } = result;
    setCounts({ contentLikeCount, contentDislikeCount });
    setViewerReaction(viewerReaction);
    setReactionReady(true);
  }

  function react(reaction: Reaction) {
    if (signedIn === null || pending.current) return;
    if (!signedIn) { open('login', reaction); return; }
    void run(async signal => {
      initialViewer.current?.abort();
      if (reactionReady) {
        setReactionReady(false);
        await request(item + '/' + reaction, viewerReaction === reaction ? 'DELETE' : 'PUT', undefined, signal);
      }
      await refreshReactions(signal);
    }, reaction);
  }
  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    form.reset();
    void run(async signal => {
      initialViewer.current?.abort();
      setSignedIn(current => current ?? false);
      await request('/auth/login', 'POST', { username: values.get('username'), email: values.get('email'), password: values.get('password') }, signal);
      const value = await favoriteStatus(id, signal);
      if (signal.aborted) return;
      setSignedIn(true);
      setFavorite(value);
      setModal(null);
      setMediaError(false);
      try {
        await refreshReactions(signal);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RequestError && error.status === 401) {
          clearSession();
          open('login', authReason);
          return;
        }
        setNotice({ text: errorText, kind: 'error' });
      }
      const editions = await loadMedia(id, signal).catch(() => null);
      if (!signal.aborted) {
        setMedia(editions?.editions ?? null);
        setMediaGate(editions?.gate ?? null);
        setMediaError(editions === null);
      }
    }, 'login');
  }

  function logout() {
    pending.current?.abort();
    pending.current = null;
    initial.current?.abort();
    initialViewer.current?.abort();
    clearSession();
    setNotice(null);
    setModal(null);
    void run(async signal => {
      await request('/auth/logout', 'POST', undefined, signal);
      setMediaError(false);
      const available = await loadMedia(id, signal);
      if (!signal.aborted) { setMedia(available.editions); setMediaGate(available.gate); }
    });
  }

  function sendComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signedIn) { open('login', 'comment'); return; }
    const form = event.currentTarget;
    const body = String(new FormData(form).get('comment')).trim();
    if (!body) return;
    void run(async signal => {
      await request(item + '/comments', 'POST', { body }, signal);
      if (signal.aborted) return;
      form.reset();
      setNotice({ text: 'نظر شما با موفقیت ثبت شد.', kind: 'success' });
    }, 'comment');
  }

  function loadMore() {
    if (!comments?.nextCursor || commentLoading) return;
    const cursor = comments.nextCursor;
    setCommentLoading(true);
    setCommentError(false);
    void request<Comments>(item + '/comments?after=' + encodeURIComponent(cursor))
      .then(result => setComments(current => current?.nextCursor === cursor
        ? { ...result, items: [...current.items, ...result.items] } : current))
      .catch(() => setCommentError(true)).finally(() => setCommentLoading(false));
  }

  return <MovieDetailView {...props} item={item} favorite={favorite} likes={counts?.contentLikeCount ?? null}
    dislikes={counts?.contentDislikeCount ?? null} likedHere={signedIn === true && viewerReaction === 'like'}
    dislikedHere={signedIn === true && viewerReaction === 'dislike'} reactionDisabled={signedIn === null || busy}
    signedIn={signedIn === true} busy={busy} media={media} mediaError={mediaError} mediaGate={mediaGate} comments={comments}
    commentError={commentError} commentLoading={commentLoading} modal={modal} notice={notice}
    authReason={authReason} formError={formError} videoError={videoError} playback={playback}
    variant={variant} qualities={qualities} toggleFavorite={toggleFavorite} like={() => react('like')}
    dislike={() => react('dislike')} openDownloadSignIn={() => open('login', 'download')}
    openTrailer={() => open('trailer')} openPlayer={url => {
      setQualities([]);
      setVariant(null);
      setPlayback(api + url);
      open('player');
    }} closeModal={() => { setModal(null); setPlayback(null); }}
    selectVariant={url => { setVariant(url); setVideoError(false); }} onVideoError={() => setVideoError(true)}
    sendComment={sendComment} login={login} logout={logout} loadMore={loadMore} />;
}
