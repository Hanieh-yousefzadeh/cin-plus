import type Hls from 'hls.js';
import { useEffect, useRef, useState, type VideoHTMLAttributes } from 'react';
import { loadSource, preferredRendition, unreachable, type Delivery, type Quality } from './player-source';
import type { PlayerContext } from './series-player-data';

type FullscreenVideo = HTMLVideoElement & {
  webkitSupportsFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
};

export function usePlayerPlayback(context: PlayerContext, edition?: string) {
  const video = useRef<FullscreenVideo>(null);
  const stage = useRef<HTMLElement>(null);
  const engine = useRef<Hls | null>(null);
  const resume = useRef<{ time: number; playing: boolean } | null>(null);
  const autoplayAttempted = useRef(false);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [attempt, setAttempt] = useState(0);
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
      if (!context.defaultQuality) element.src = source.url;
      void fetch(source.url, { cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]) }).then(async response => {
        if (!response.ok) throw new Error('Manifest unavailable.');
        const options = (await response.text()).split(/\r?\n/).flatMap((line, level) => {
          const url = line.trim();
          const base = source.url.split('?')[0].replace(/master\.m3u8$/, '');
          const match = url.startsWith(base) && /^(480|720|1080)\/[a-zA-Z0-9_-]+\/stream\.m3u8(?:\?watch=[a-f0-9-]+)?$/.exec(url.slice(base.length));
          return match ? [{ label: Number(match[1]), level, url }] : [];
        });
        if (abort.signal.aborted) return;
        setQualities(options);
        if (context.defaultQuality) {
          const preferred = preferredRendition(options, context.defaultQuality);
          element.src = preferred?.url ?? source.url;
          setQuality(preferred?.level ?? -1);
        }
      }).catch(() => {
        if (!abort.signal.aborted && context.defaultQuality) element.src = source.url;
      });
    } else {
      void import('hls.js').then(({ default: HlsEngine }) => {
        if (abort.signal.aborted) return;
        if (!HlsEngine.isSupported()) { unsupported(); return; }
        const hls = new HlsEngine({ autoStartLoad: false });
        player = hls;
        engine.current = hls;
        player.on(HlsEngine.Events.MANIFEST_PARSED, (_, data) => {
          const options = data.levels.flatMap((level, index) => level.height > 0
            ? [{ label: level.height, level: index }] : []);
          setQualities(options);
          hls.startLevel = preferredRendition(options, context.defaultQuality)?.level ?? -1;
          hls.startLoad();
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
  }, [source, context.defaultQuality]);

  function retry() {
    setDelivery(null); setReady(false); setPlaying(false); setBuffering(false); setError('');
    setQualities([]); setQuality(-1); setCurrent(0); setDuration(0); resume.current = null;
    autoplayAttempted.current = false;
    setClickToPlay(false);
    setAttempt(count => count + 1);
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
  function play() {
    const element = video.current;
    if (element?.paused) void element.play().catch(() => setError('پخش آغاز نشد. دوباره تلاش کنید.'));
    else element?.pause();
  }

  function changeVolume(level: number) {
    const element = video.current;
    if (!element) return;
    element.volume = level;
    element.muted = false;
  }

  function toggleMute() {
    if (video.current) video.current.muted = !video.current.muted;
  }

  function seekTo(time: number) {
    if (video.current) video.current.currentTime = time;
  }

  const videoEvents = {
    onLoadedMetadata: event => {
      const element = event.currentTarget;
      if (Number.isFinite(element.duration)) setDuration(element.duration);
      if (resume.current) {
        const { time, playing } = resume.current;
        resume.current = null;
        element.currentTime = Math.min(time, Number.isFinite(element.duration) ? element.duration : time);
        if (playing) void element.play().catch(() => {});
      }
    },
    onCanPlay: event => startWhenReady(event.currentTarget),
    onPlaying: event => { setPlaying(true); setBuffering(false); setClickToPlay(false); void progress(event.currentTarget, event.timeStamp); },
    onPause: () => setPlaying(false),
    onEnded: event => completeWatch(event.currentTarget, event.timeStamp),
    onWaiting: () => setBuffering(true),
    onTimeUpdate: event => {
      const element = event.currentTarget;
      setCurrent(element.currentTime);
      if (!element.paused) void progress(element, event.timeStamp);
    },
    onVolumeChange: event => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); },
    onError: () => { if (source) setError('پخش این نسخه ممکن نیست.'); },
  } satisfies VideoHTMLAttributes<HTMLVideoElement>;

  return { video, stage, source, delivery, fullscreenError, qualities, quality, ready, playing, buffering,
    error, current, duration, volume, muted, clickToPlay, pictureInPicture, full, videoEvents,
    retry, changeQuality, fullscreen, togglePictureInPicture, play, changeVolume, toggleMute, seekTo };
}
