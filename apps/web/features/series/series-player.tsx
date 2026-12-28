'use client';

import type Hls from 'hls.js';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MovieAuthPrompt } from '../movies/movie-auth-dialog';
import type { PlayerContext } from './series-player-data';

const proxy = '/api/viewer/movie-details';
const editions = ['persian_dubbed', 'original_fa_burned'];
const control = 'inline-grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-40 sm:size-8';
type Source = { url: string; format: 'mp4' | 'hls'; edition?: string; watch?: { id: string; url: string } };
type Quality = { label: number; level: number; url?: string };
type Delivery = { source: Source; issue?: never; error?: never } | {
  source?: never; issue: 'missing' | 'invalid' | 'unreachable' | 'sign-in' | 'subscription'; error: string;
};
type FullscreenVideo = HTMLVideoElement & {
  webkitSupportsFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
};
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const mediaId = new RegExp(`^${uuid}$`);
const hlsPath = new RegExp(`^/media/${uuid}/editions/${uuid}/releases/${uuid}/hls/master\\.m3u8$`);
const missingVideo = { issue: 'missing', error: 'نسخه‌ای برای تماشای آنلاین در دسترس نیست.' } as const;
const invalidVideo = { issue: 'invalid', error: 'نشانی یا قالب ویدیو معتبر نیست.' } as const;
const unreachable = { issue: 'unreachable', error: 'دریافت اطلاعات پخش ممکن نشد. دوباره تلاش کنید.' } as const;

export async function loadSource(context: PlayerContext, edition: string | undefined, signal: AbortSignal): Promise<Delivery> {
  if (!mediaId.test(context.id)) return invalidVideo;
  if (context.trailer) {
    const url = proxy + '/catalog/items/' + context.id + '/trailer';
    const response = await fetch(url, { signal, cache: 'no-store', headers: { Range: 'bytes=0-0' } });
    const format = response.headers.get('content-type')?.split(';')[0].trim();
    await response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 410) return { issue: 'missing', error: 'تریلر در دسترس نیست.' };
    if (!response.ok) return unreachable;
    return format === 'video/mp4' ? { source: { url, format: 'mp4' } } : invalidVideo;
  }
  const response = await fetch(proxy + '/media/' + context.id, { signal, cache: 'no-store' });
  if (response.status === 401) return { issue: 'sign-in', error: 'برای تماشای آنلاین وارد حساب شوید.' };
  if (response.status === 403) return { issue: 'subscription', error: 'پخش این محتوا به اشتراک فعال نیاز دارد.' };
  if (response.status === 404 || response.status === 410) return missingVideo;
  if (!response.ok) return unreachable;
  const data: unknown = await response.json().catch(() => null);
  if (!data || typeof data !== 'object' || !('editions' in data) || !Array.isArray(data.editions)) return invalidVideo;

  const candidates: unknown[] = data.editions;
  let invalid = false;
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || !('edition' in candidate) || typeof candidate.edition !== 'string') {
      invalid = true;
      continue;
    }
    if (!editions.includes(candidate.edition) || (edition && candidate.edition !== edition)) continue;
    if ('masterUrl' in candidate && candidate.masterUrl === null) continue;
    if (!('masterUrl' in candidate) || typeof candidate.masterUrl !== 'string'
      || !candidate.masterUrl.startsWith('/media/' + context.id + '/') || !hlsPath.test(candidate.masterUrl)) {
      invalid = true;
      continue;
    }
    const url = proxy + candidate.masterUrl;
    const activity = url.replace(/\/hls\/master\.m3u8$/, '/activity/watch');
    const watch = await fetch(activity, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]) })
      .then(async response => {
        if (!response.ok) return;
        const { id } = await response.json();
        if (typeof id === 'string' && mediaId.test(id)) return { id, url: activity };
      })
      .catch(() => undefined);
    return { source: {
      url: watch ? url + '?watch=' + encodeURIComponent(watch.id) : url,
      format: 'hls', edition: candidate.edition, watch,
    } };
  }
  return invalid ? invalidVideo : missingVideo;
}

function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}

const playerIcons = {
  'arrow-left': 'm12 19-7-7 7-7M5 12h14',
  settings: 'M10 3h4l.5 2.4 2 .9 2.1-1 2.1 3.5-1.6 1.8v2.8l1.6 1.8-2.1 3.5-2.1-1-2 .9L14 21h-4l-.5-2.4-2-.9-2.1 1-2.1-3.5 1.6-1.8v-2.8L3.3 8.8l2.1-3.5 2.1 1 2-.9L10 3z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  play: 'm8 5 11 7-11 7V5z',
  pause: 'M9 5v14m6-14v14',
  'volume-2': 'M11 5 6 9H3v6h3l5 4V5m4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  'volume-x': 'M11 5 6 9H3v6h3l5 4V5m5 4 6 6m0-6-6 6',
  'picture-in-picture-2': 'M9 19H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3M12 12h10v7H12zm-7-5 5 4M5 11V7h4',
  maximize: 'M9 3H4a1 1 0 0 0-1 1v5m12-6h5a1 1 0 0 1 1 1v5M3 15v5a1 1 0 0 0 1 1h5m12-6v5a1 1 0 0 1-1 1h-5',
  minimize: 'M3 9h5a1 1 0 0 0 1-1V3m6 0v5a1 1 0 0 0 1 1h5M3 15h5a1 1 0 0 1 1 1v5m6 0v-5a1 1 0 0 1 1-1h5',
};

function PlayerIcon({ name }: { name: keyof typeof playerIcons }) {
  return <svg viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
    <path d={playerIcons[name]} />
  </svg>;
}

export function SeriesPlayer({ context, edition }: { context: PlayerContext; edition?: string }) {
  const video = useRef<FullscreenVideo>(null);
  const stage = useRef<HTMLElement>(null);
  const settingsPanel = useRef<HTMLElement>(null);
  const engine = useRef<Hls | null>(null);
  const resume = useRef<{ time: number; playing: boolean } | null>(null);
  const autoplayAttempted = useRef(false);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [settings, setSettings] = useState(false);
  const [full, setFull] = useState(false);
  const [fullscreenError, setFullscreenError] = useState('');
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
  const [clickToPlay, setClickToPlay] = useState(false);
  const [pictureInPicture, setPictureInPicture] = useState(false);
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
      if (!abort.signal.aborted) setDelivery(unreachable);
    });
    return () => abort.abort();
  }, [context, edition, attempt]);

  useEffect(() => {
    const entered = () => setFull(true);
    const exited = () => setFull(false);
    const sync = () => setFull(document.fullscreenElement === stage.current);
    const element = video.current;
    document.addEventListener('fullscreenchange', sync);
    element?.addEventListener('webkitbeginfullscreen', entered);
    element?.addEventListener('webkitendfullscreen', exited);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      element?.removeEventListener('webkitbeginfullscreen', entered);
      element?.removeEventListener('webkitendfullscreen', exited);
    };
  }, []);

  useEffect(() => {
    if (settings && !full && window.matchMedia('(max-width: 639px)').matches) {
      settingsPanel.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [settings, full]);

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
            setError(data.type === HlsEngine.ErrorTypes.NETWORK_ERROR
              ? 'بارگیری ویدیو قطع شد. دوباره تلاش کنید.' : 'پخش این جریان ویدیو ممکن نیست.');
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
    autoplayAttempted.current = false;
    setClickToPlay(false);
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
    setFullscreenError('');
    try {
      if (document.fullscreenElement === stage.current) { await document.exitFullscreen(); return; }
      if (stage.current?.requestFullscreen && document.fullscreenEnabled) {
        await stage.current.requestFullscreen();
        return;
      }
    } catch { /* A browser may reserve fullscreen for the native video element. */ }
    try {
      if (video.current?.webkitEnterFullscreen && video.current.webkitSupportsFullscreen) {
        video.current.webkitEnterFullscreen();
        return;
      }
    } catch { /* Leave inline playback available if native fullscreen is denied. */ }
    setFullscreenError('تمام‌صفحه در این مرورگر در دسترس نیست.');
  }

  const timeLimit = duration || (context.durationMinutes ?? 0) * 60;
  const seek = timeLimit ? Math.min(current / timeLimit, 1) * 100 : 0;
  const volumeLevel = muted ? 0 : volume;
  const editionLabel = source?.edition === 'original_fa_burned' ? 'زبان اصلی با زیرنویس فارسی'
    : source?.edition === 'persian_dubbed' ? 'دوبله فارسی' : undefined;

  function startWhenReady(element: HTMLVideoElement) {
    setReady(true);
    setBuffering(false);
    setPictureInPicture(document.pictureInPictureEnabled && typeof element.requestPictureInPicture === 'function');
    if (autoplayAttempted.current || !source) return;
    autoplayAttempted.current = true;
    void element.play().catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      if (reason instanceof DOMException && reason.name === 'NotAllowedError') setClickToPlay(true);
      else setError('پخش این نسخه ممکن نیست.');
    });
  }

  async function togglePictureInPicture() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.current?.requestPictureInPicture();
    } catch { /* Picture-in-picture may be unavailable for this source. */ }
  }
  const play = () => {
    const element = video.current;
    if (element?.paused) void element.play().catch(() => setError('پخش آغاز نشد. دوباره تلاش کنید.'));
    else element?.pause();
  };
  const options = [{ label: 0, level: -1 }, ...qualities.toSorted((a, b) => b.label - a.label)];
  const qualityMenu = <div role="group" aria-label="کیفیت پخش" className="western-digits flex flex-wrap items-center gap-1.5" dir="ltr">
    {options.map(option => <button key={option.level} type="button" aria-pressed={quality === option.level}
      onClick={() => changeQuality(option.level)}
      className="min-h-8 cursor-pointer rounded-md border border-white/30 bg-[#151515] px-2 text-xs hover:text-[#a879ee] focus-visible:outline-2 focus-visible:outline-[#a879ee] aria-pressed:border-[#a879ee] aria-pressed:bg-[#9747ff]/15 aria-pressed:text-[#d4b5ff]">
      {option.label ? option.label + 'p' : 'خودکار'}
    </button>)}
  </div>;
  function volumeControl(vertical = false) {
    return <label className={vertical ? 'inline-flex w-fit rounded-full bg-[#2b2b2e] p-1.5' : 'flex items-center gap-3 text-sm'}>
      {!vertical && 'صدا'}
      <input aria-label="بلندی صدا" type="range" min="0" max="1" step="0.05" value={volumeLevel}
        disabled={!source} onChange={event => {
          if (video.current) { video.current.volume = Number(event.target.value); video.current.muted = false; }
        }} style={vertical ? { background: `linear-gradient(to top, #9747ff ${volumeLevel * 100}%, #151515 ${volumeLevel * 100}%)` } : undefined}
        className={vertical
          ? 'h-16 w-1.5 cursor-pointer appearance-none rounded-full focus-visible:outline-2 focus-visible:outline-[#a879ee] [direction:rtl] [writing-mode:vertical-lr] [&::-moz-range-thumb]:size-1.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#9747ff] [&::-webkit-slider-thumb]:size-1.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#9747ff]'
          : 'w-24 cursor-pointer accent-[#9747ff]'} />
    </label>;
  }
  const settingsContent = <>
    {editionLabel && <p className="text-sm text-white/80">{editionLabel}</p>}
    {qualities.length > 0 && qualityMenu}
    {volumeControl()}
  </>;
  const message = error || delivery?.error;
  return <main className="min-h-dvh bg-[#1e1e1e] p-3 text-white sm:p-8 lg:p-12" lang="fa" dir="rtl">
    <div className="mx-auto max-w-7xl gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-6" dir="ltr">
      <div className="min-w-0">
        <section ref={stage} className="group relative min-w-0 overflow-hidden rounded-xl bg-[#151515] fullscreen:grid fullscreen:place-items-center fullscreen:rounded-none"
          aria-label="پخش‌کننده CIN+">
          <video ref={video} playsInline preload="auto" className="block aspect-video w-full bg-[#151515] object-contain sm:aspect-[1.95] group-fullscreen:h-dvh group-fullscreen:aspect-auto"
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
            onCanPlay={event => startWhenReady(event.currentTarget)}
            onPlaying={event => { setPlaying(true); setBuffering(false); setClickToPlay(false); void progress(event.currentTarget, event.timeStamp); }}
            onPause={() => setPlaying(false)} onEnded={event => completeWatch(event.currentTarget, event.timeStamp)}
            onWaiting={() => setBuffering(true)} onTimeUpdate={event => {
              const element = event.currentTarget;
              setCurrent(element.currentTime);
              if (!element.paused) void progress(element, event.timeStamp);
            }}
            onVolumeChange={event => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
            onError={() => { if (source) setError('پخش این نسخه ممکن نیست.'); }} />
          <header className="absolute inset-x-0 top-0 flex items-center gap-1 bg-linear-to-b from-black/75 to-transparent p-2 sm:gap-2 sm:p-4">
            <Link href={context.backHref} className={control} aria-label="بازگشت به جزئیات"><PlayerIcon name="arrow-left" /></Link>
            <div className="min-w-0 flex-1">
              <h1 className="wrap-anywhere text-sm font-medium sm:text-base"><bdi>{context.title}</bdi></h1>
              {context.subtitle && <p className="western-digits text-xs text-white/75 sm:hidden"><bdi>{context.subtitle}</bdi></p>}
            </div>
            {context.subtitle && <p className="western-digits hidden max-w-[48%] text-end text-xs text-white/80 sm:block" dir="rtl">
              <bdi>{[context.subtitle, editionLabel].filter(Boolean).join(' · ')}</bdi>
            </p>}
            <button type="button" onClick={() => setSettings(value => !value)} aria-label="تنظیمات پخش"
              aria-expanded={settings} className={control}><PlayerIcon name="settings" /></button>
          </header>
          {settings && <div className="absolute inset-e-3 top-14 z-10 hidden max-w-[calc(100%-1.5rem)] gap-3 rounded-xl bg-[#191921] p-3 group-fullscreen:grid" dir="rtl">
            {settingsContent}
          </div>}
          {!message && (!ready || buffering) && <p role="status" dir="rtl"
            className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-sm">
            {buffering ? 'در حال بارگیری ویدیو…' : 'در حال آماده‌سازی پخش…'}
          </p>}
          {!message && ready && clickToPlay && !playing && <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <button type="button" className={control + ' pointer-events-auto w-auto bg-[#191919]/90 px-4'} onClick={play}>پخش ویدیو</button>
          </div>}
          <div className="western-digits absolute inset-x-2 bottom-2 flex flex-wrap items-center gap-x-1 rounded-3xl bg-[#191919]/90 px-2 py-1 text-xs sm:inset-x-4 sm:bottom-4 sm:gap-x-2">
            <button type="button" className={control} disabled={!ready || Boolean(message)}
              aria-label={playing ? 'توقف' : 'پخش'} onClick={play}><PlayerIcon name={playing ? 'pause' : 'play'} /></button>
            <button type="button" className={control} disabled={!source} aria-label={muted ? 'وصل صدا' : 'قطع صدا'}
              onClick={() => { if (video.current) video.current.muted = !video.current.muted; }}><PlayerIcon name={muted ? 'volume-x' : 'volume-2'} /></button>
            <bdi>{formatTime(current)}</bdi>
            <input type="range" min="0" max={timeLimit || 1} step="0.1" value={Math.min(current, timeLimit || 1)}
              aria-label="زمان پخش" disabled={!ready || !timeLimit}
              onChange={event => { if (video.current) video.current.currentTime = Number(event.target.value); }}
              style={{ background: `linear-gradient(to right, #9747ff ${seek}%, #46464e ${seek}%)` }}
              className="order-last mb-1 h-1.5 min-w-0 basis-full cursor-pointer appearance-none rounded-full focus-visible:outline-2 focus-visible:outline-[#a879ee] disabled:cursor-default sm:order-0 sm:mb-0 sm:flex-1 sm:basis-auto [&::-moz-range-thumb]:size-2.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#9747ff] [&::-webkit-slider-thumb]:size-2.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#9747ff]" />
            <bdi>{formatTime(timeLimit)}</bdi>
            {context.season && pictureInPicture && <button type="button" className={control} disabled={!ready}
              aria-label="تصویر در تصویر" onClick={() => void togglePictureInPicture()}><PlayerIcon name="picture-in-picture-2" /></button>}
            {qualities.length > 0 && <button type="button" className={control} aria-expanded={settings}
              aria-label="کیفیت پخش" onClick={() => setSettings(value => !value)}><span className="rounded-sm bg-white px-0.5 text-[0.55rem] font-bold text-black">HD</span></button>}
            <button type="button" className={control} aria-label={full ? 'خروج از تمام صفحه' : 'تمام صفحه'}
              aria-pressed={full} onClick={() => void fullscreen()}><PlayerIcon name={full ? 'minimize' : 'maximize'} /></button>
          </div>
        </section>
      {fullscreenError && <p role="status" dir="rtl" className="mt-3 text-sm text-white/75">{fullscreenError}</p>}
      {message && <div dir="rtl" data-playback-issue={error ? 'playback' : delivery?.issue} className="mt-4 rounded-xl border border-white/15 bg-[#191921] p-4">
        <p role="alert">{message}</p>
        {delivery?.issue === 'sign-in' ? <div className="mt-4"><MovieAuthPrompt reason="download" login={login} busy={loginBusy} error={loginError} /></div>
          : (error || delivery?.issue === 'unreachable' || delivery?.issue === 'invalid') &&
            <button type="button" className={control + ' mt-2 w-auto px-3'} onClick={retry}>تلاش دوباره</button>}
      </div>}
      {(context.season || settings) && <div className={'mt-6 grid gap-4 ' + (context.season && settings ? 'sm:grid-cols-2' : '')} dir="ltr">
        {context.season && <nav aria-label="تمامی قسمت‌های فصل" className="rounded-xl bg-[#121212] p-4 sm:p-5" dir="rtl">
          <h2 className="mb-4 text-sm">تمامی قسمت‌ها</h2>
          <p className="mb-2 rounded-lg bg-[#1e1e1e] px-3 py-2 text-sm">فصل {context.season.number}</p>
          <ul className="flex flex-wrap gap-2">
            {context.season.episodes.map(episode => <li key={episode.id}>
              <Link href={episode.href} aria-current={episode.id === context.id ? 'page' : undefined}
                title={episode.title} className="inline-flex min-h-9 items-center rounded-md bg-[#242424] px-3 text-xs hover:bg-[#9747ff]/25 focus-visible:outline-2 focus-visible:outline-[#a879ee] aria-[current=page]:bg-[#5727be]">
                {episode.number == null ? episode.title : 'قسمت ' + episode.number}
              </Link>
            </li>)}
          </ul>
        </nav>}
        {settings && <section ref={settingsPanel} aria-label="تنظیمات پخش" className="grid content-start gap-4 rounded-xl bg-[#121212] p-4 sm:p-5" dir="rtl">
          <h2 className="text-sm">تنظیمات پخش</h2>
          {settingsContent}
        </section>}
      </div>}
      </div>
      {source && <aside aria-label="کنترل‌های پخش" className="hidden max-w-44 self-start lg:grid lg:justify-items-start lg:gap-3" dir="ltr">
        {qualities.length > 0 && <div className="rounded-lg bg-[#151515] p-1.5">{qualityMenu}</div>}
        {volumeControl(true)}
      </aside>}
    </div>
  </main>;
}
