'use client';

import { Icon } from '@iconify/react';
import type Hls from 'hls.js';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MovieAuthPrompt } from '../movies/movie-auth-dialog';
import type { PlayerContext } from './series-player-data';

const proxy = '/api/viewer/movie-details';
const editions = ['persian_dubbed', 'original_fa_burned'];
const control = 'inline-grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-white/10 focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-40';
type Source = { url: string; format: 'mp4' | 'hls'; watch?: { id: string; url: string } };
type Quality = { label: number; level: number; url?: string };
type Delivery = { source?: Source; error?: string; signIn?: boolean };

function hlsSource(id: string, url: unknown): url is string {
  if (typeof url !== 'string' || !url.startsWith('/media/' + id + '/')) return false;
  return /^\/media\/[^/]+\/editions\/[a-f0-9-]+\/releases\/[a-f0-9-]+\/hls\/master\.m3u8$/.test(url);
}

async function loadSource(context: PlayerContext, edition: string | undefined, signal: AbortSignal): Promise<Delivery> {
  if (context.trailer) {
    const url = proxy + '/catalog/items/' + context.id + '/trailer';
    const response = await fetch(url, { signal, cache: 'no-store', headers: { Range: 'bytes=0-0' } });
    const playable = response.ok && response.headers.get('content-type')?.split(';')[0] === 'video/mp4';
    await response.body?.cancel().catch(() => {});
    return playable ? { source: { url, format: 'mp4' } } : { error: 'تریلر در دسترس نیست.' };
  }
  const response = await fetch(proxy + '/media/' + context.id, { signal, cache: 'no-store' });
  if (response.status === 401) return { signIn: true, error: 'برای تماشای آنلاین وارد حساب شوید.' };
  if (response.status === 403) return { error: 'پخش این محتوا به اشتراک فعال نیاز دارد.' };
  if (response.status === 404) return { error: 'نسخه‌ای برای تماشای آنلاین در دسترس نیست.' };
  if (!response.ok) throw new Error('Delivery request failed.');
  const data: { editions: { edition: string; masterUrl: unknown }[] } = await response.json();
  const selected = data.editions.find(row => editions.includes(row.edition)
    && (!edition || row.edition === edition) && hlsSource(context.id, row.masterUrl));
  if (selected && hlsSource(context.id, selected.masterUrl)) {
    const url = proxy + selected.masterUrl;
    const activity = url.replace(/\/hls\/master\.m3u8$/, '/activity/watch');
    const watch = await fetch(activity, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]) })
      .then(async response => response.ok ? { id: String((await response.json()).id), url: activity } : undefined)
      .catch(() => undefined);
    return { source: { url: watch ? url + '?watch=' + encodeURIComponent(watch.id) : url, format: 'hls', watch } };
  }
  return { error: 'نسخه‌ای برای تماشای آنلاین در دسترس نیست.' };
}

function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}

function PlayerIcon({ name }: { name: string }) {
  return <Icon icon={'lucide:' + name} className="size-5" aria-hidden="true" />;
}

export function SeriesPlayer({ context, edition }: { context: PlayerContext; edition?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLElement>(null);
  const engine = useRef<Hls | null>(null);
  const resume = useRef<{ time: number; playing: boolean } | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [settings, setSettings] = useState(false);
  const [qualities, setQualities] = useState<Quality[]>([]);
  const [quality, setQuality] = useState(-1);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const source = delivery?.source;
  const lastProgress = useRef({ at: -Infinity, session: '', pending: Promise.resolve() });
  const savedRanges = useRef<{ session?: string; ranges: [number, number][] }>({ ranges: [] });

  function playbackRanges(element: HTMLVideoElement) {
    const session = source?.watch?.id;
    const ranges = savedRanges.current.session === session ? [...savedRanges.current.ranges] : [];
    for (let index = 0; index < element.played.length; index++) {
      ranges.push([element.played.start(index), element.played.end(index)]);
    }
    const merged: [number, number][] = [];
    for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && last[1] >= start) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  function progress(element: HTMLVideoElement, at: number, final = false) {
    const session = source?.watch;
    if (!session || element.seeking) return Promise.resolve();
    const previous = lastProgress.current;
    if (!final && previous.session === session.id && at - previous.at < 5000) return previous.pending;
    const position = Math.floor(element.currentTime * 1000);
    const pending = previous.pending.then(async () => {
      await fetch(session.url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: session.id, position }), signal: AbortSignal.timeout(3000) }).catch(() => {});
    });
    lastProgress.current = { at, session: session.id, pending };
    return pending;
  }

  function completeWatch(element: HTMLVideoElement, at: number) {
    setPlaying(false);
    const session = source?.watch;
    if (!session) return;
    const played = playbackRanges(element).reduce((sum, [start, end]) => sum + end - start, 0);
    if (!Number.isFinite(element.duration) || Math.floor(played * 1000) < Math.ceil(element.duration * 800)) return;
    void progress(element, at, true).then(() => fetch(session.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ id: session.id, amount: String(Math.floor(played * 1000)) }),
    })).catch(() => {});
  }

  useEffect(() => {
    const abort = new AbortController();
    void loadSource(context, edition, abort.signal).then(result => {
      if (!abort.signal.aborted) setDelivery(result);
    }).catch(() => {
      if (!abort.signal.aborted) setDelivery({ error: 'دریافت اطلاعات پخش ممکن نشد.' });
    });
    return () => abort.abort();
  }, [context, edition, attempt]);

  useEffect(() => {
    const element = video.current;
    if (!source || !element) return;
    const abort = new AbortController();
    let player: Hls | undefined;
    const unsupported = () => {
      if (!abort.signal.aborted) setError('پخش در این مرورگر یا برای این نسخه در دسترس نیست.');
    };
    if (source.format === 'mp4') {
      element.src = source.url;
    } else if (element.canPlayType('application/vnd.apple.mpegurl')) {
      element.src = source.url;
      void fetch(source.url, { cache: 'no-store', signal: abort.signal }).then(async response => {
        if (!response.ok) throw new Error('Manifest unavailable.');
        const options = (await response.text()).split(/\r?\n/).flatMap((line, level) => {
          const url = line.trim();
          const base = source.url.split('?')[0].replace(/master\.m3u8$/, '');
          const match = url.startsWith(base) && /^(480|720|1080)\/[a-zA-Z0-9_-]+\/stream\.m3u8(?:\?watch=[a-f0-9-]+)?$/.exec(url.slice(base.length));
          return match ? [{ label: Number(match[1]), level, url }] : [];
        });
        if (!abort.signal.aborted) setQualities(options);
      }).catch(() => {});
    } else {
      void import('hls.js').then(({ default: HlsEngine }) => {
        if (abort.signal.aborted) return;
        if (!HlsEngine.isSupported()) { unsupported(); return; }
        player = new HlsEngine();
        engine.current = player;
        player.on(HlsEngine.Events.MANIFEST_PARSED, (_, data) => {
          setQualities(data.levels.flatMap((level, index) => level.height > 0
            ? [{ label: level.height, level: index }] : []));
        });
        player.on(HlsEngine.Events.ERROR, (_, data) => {
          if (data.fatal) {
            unsupported();
            player?.stopLoad();
          }
        });
        player.loadSource(source.url);
        player.attachMedia(element);
      }).catch(unsupported);
    }
    return () => {
      abort.abort();
      player?.destroy();
      engine.current = null;
      element.removeAttribute('src');
      element.load();
    };
  }, [source]);

  function retry() {
    setDelivery(null); setReady(false); setPlaying(false); setBuffering(false); setError('');
    setQualities([]); setQuality(-1); setCurrent(0); setDuration(0); resume.current = null;
    setAttempt(count => count + 1);
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true); setLoginError('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch(proxy + '/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.get('username'), email: form.get('email'), password: form.get('password') }),
      });
      if (!response.ok) throw new Error('Login failed.');
      retry();
    } catch { setLoginError('ورود انجام نشد. دوباره تلاش کنید.'); }
    finally { setLoginBusy(false); }
  }

  function changeQuality(level: number) {
    const element = video.current;
    if (!element || !source || quality === level) return;
    setQuality(level);
    if (engine.current) { engine.current.currentLevel = level; return; }
    const url = level < 0 ? source.url : qualities.find(option => option.level === level)?.url;
    if (url) {
      resume.current = resume.current ?? { time: element.currentTime, playing: !element.paused };
      setReady(false); setError('');
      savedRanges.current = { session: source.watch?.id, ranges: playbackRanges(element) };
      element.src = url;
    }
  }

  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stage.current?.requestFullscreen) await stage.current.requestFullscreen();
      else (video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
    } catch { /* Fullscreen may be unavailable in the current browser context. */ }
  }

  const timeLimit = duration || (context.durationMinutes ?? 0) * 60;
  const play = () => {
    const element = video.current;
    if (element?.paused) void element.play().catch(() => setError('پخش آغاز نشد. دوباره تلاش کنید.'));
    else element?.pause();
  };
  const options = [{ label: 0, level: -1 }, ...qualities.toSorted((a, b) => b.label - a.label)];
  const qualityMenu = <div role="group" aria-label="کیفیت پخش" className="western-digits flex flex-wrap gap-2" dir="ltr">
    {options.map(option => <button key={option.level} type="button" aria-pressed={quality === option.level}
      onClick={() => changeQuality(option.level)}
      className="min-h-10 cursor-pointer rounded-lg border border-white/30 px-3 text-xs hover:text-[#a879ee] focus-visible:outline-[#a879ee] aria-pressed:border-[#a879ee] aria-pressed:text-[#a879ee]">
      {option.label ? option.label + 'p' : 'خودکار'}
    </button>)}
  </div>;
  const message = error || delivery?.error;
  return <main className="min-h-dvh bg-[#20201f] p-3 text-white sm:p-8 lg:p-12" lang="fa" dir="rtl">
    <div className="mx-auto max-w-7xl">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto]" dir="ltr">
        <section ref={stage} className="relative min-w-0 overflow-hidden rounded-xl bg-[#151515] fullscreen:grid fullscreen:place-items-center"
          aria-label="پخش‌کننده CIN+">
          <video ref={video} playsInline preload="metadata" className="block aspect-video w-full bg-[#151515] object-contain fullscreen:max-h-dvh"
            onLoadedMetadata={event => {
              const element = event.currentTarget;
              if (Number.isFinite(element.duration)) setDuration(element.duration);
              if (resume.current) {
                const { time, playing } = resume.current;
                resume.current = null;
                element.currentTime = Math.min(time, Number.isFinite(element.duration) ? element.duration : time);
                if (playing) void element.play().catch(() => {});
              }
            }}
            onCanPlay={() => { setReady(true); setBuffering(false); }}
            onPlaying={event => { setPlaying(true); setBuffering(false); void progress(event.currentTarget, event.timeStamp); }}
            onPause={() => setPlaying(false)} onEnded={event => completeWatch(event.currentTarget, event.timeStamp)}
            onWaiting={() => setBuffering(true)} onTimeUpdate={event => {
              const element = event.currentTarget;
              setCurrent(element.currentTime);
              if (!element.paused) void progress(element, event.timeStamp);
            }}
            onVolumeChange={event => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
            onError={() => { if (source) setError('پخش این نسخه ممکن نیست.'); }} />
          <header className="absolute inset-x-0 top-0 flex items-start gap-2 bg-linear-to-b from-black/75 to-transparent p-2 sm:p-4">
            <Link href={context.backHref} className={control} aria-label="بازگشت به جزئیات"><PlayerIcon name="arrow-left" /></Link>
            <div className="min-w-0 flex-1 pt-1.5">
              <h1 className="wrap-anywhere text-sm font-medium sm:text-base"><bdi>{context.title}</bdi></h1>
              {context.subtitle && <p className="western-digits text-xs text-white/75"><bdi>{context.subtitle}</bdi></p>}
            </div>
            <button type="button" onClick={() => setSettings(value => !value)} aria-label="تنظیمات پخش"
              aria-expanded={settings} className={control}><PlayerIcon name="settings" /></button>
          </header>
          {settings && <div className="absolute inset-e-3 top-14 z-10 grid max-w-[calc(100%-1.5rem)] gap-3 rounded-xl border border-white/15 bg-[#191921] p-3" dir="rtl">
            {qualities.length > 0 && qualityMenu}
            <label className="flex items-center gap-2 text-sm">صدا
              <input aria-label="بلندی صدا" type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume}
                onChange={event => { if (video.current) { video.current.volume = Number(event.target.value); video.current.muted = false; } }}
                className="w-24 cursor-pointer accent-[#9747ff]" />
            </label>
          </div>}
          {!message && (!ready || buffering) && <p role="status" dir="rtl"
            className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-sm">
            {buffering ? 'در حال بارگیری ویدیو…' : 'در حال آماده‌سازی پخش…'}
          </p>}
          <div className="western-digits absolute inset-x-2 bottom-2 flex flex-wrap items-center gap-x-1 rounded-2xl bg-[#191919]/90 px-2 py-1 text-xs sm:inset-x-4 sm:bottom-4 sm:gap-x-2">
            <button type="button" className={control} disabled={!ready || Boolean(message)}
              aria-label={playing ? 'توقف' : 'پخش'} onClick={play}><PlayerIcon name={playing ? 'pause' : 'play'} /></button>
            <button type="button" className={control} disabled={!source} aria-label={muted ? 'وصل صدا' : 'قطع صدا'}
              onClick={() => { if (video.current) video.current.muted = !video.current.muted; }}><PlayerIcon name={muted ? 'volume-x' : 'volume-2'} /></button>
            <bdi>{formatTime(current)}</bdi>
            <input type="range" min="0" max={timeLimit || 1} step="0.1" value={Math.min(current, timeLimit || 1)}
              aria-label="زمان پخش" disabled={!ready || !timeLimit}
              onChange={event => { if (video.current) video.current.currentTime = Number(event.target.value); }}
              className="order-last min-w-0 basis-full cursor-pointer accent-[#9747ff] disabled:cursor-default sm:order-0 sm:flex-1 sm:basis-auto" />
            <bdi>{formatTime(timeLimit)}</bdi>
            <button type="button" className={control} aria-label="تمام صفحه" onClick={() => void fullscreen()}><PlayerIcon name="maximize" /></button>
          </div>
        </section>
        {qualities.length > 0 && <aside className="hidden self-start rounded-xl bg-[#151515] p-3 lg:block">{qualityMenu}</aside>}
      </div>
      {message && <div className="mt-4 rounded-xl border border-white/15 bg-[#191921] p-4">
        <p role="alert">{message}</p>
        {delivery?.signIn ? <div className="mt-4"><MovieAuthPrompt reason="download" login={login} busy={loginBusy} error={loginError} /></div>
          : <button type="button" className={control + ' mt-2 w-auto px-3'} onClick={retry}>تلاش دوباره</button>}
      </div>}
      {(context.previous || context.next) && <nav aria-label="قسمت‌ها" className="mt-4 flex flex-wrap gap-3">
        {context.previous && <Link href={context.previous} className={control + ' w-auto px-3'}>قسمت قبلی</Link>}
        {context.next && <Link href={context.next} className={control + ' w-auto px-3'}>قسمت بعدی</Link>}
      </nav>}
    </div>
  </main>;
}
