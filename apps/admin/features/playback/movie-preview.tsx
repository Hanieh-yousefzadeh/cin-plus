import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import type { PlaybackQuality } from '../../../../shared/playback-settings';
import { catalogDisplayTitle } from '../../../web/features/catalog/display-title';
import { colors, PlaybackIcon, PlaybackSetting, previewSource, qualityOptions, sizes, type PreviewMedia } from './playback-controls';

const movieControl = 'grid size-8 shrink-0 enabled:cursor-pointer place-items-center rounded-lg border-0 bg-transparent p-0 hover:bg-white/10 focus-visible:outline-2 disabled:opacity-45';
const formatTime = (time: number) => String(Math.floor(time / 60)).padStart(2, '0') + ':' + String(Math.floor(time % 60)).padStart(2, '0');

type PreviewProps = {
  heading?: string; poster?: string; watchHref?: string; playback: PreviewMedia | null;
  quality: PlaybackQuality; onQuality: (value: string) => void;
};

type SeriesLayout = {
  metadata: string;
  catalog: ReactNode;
  editionControl: ReactNode;
  accessControls: ReactNode;
  unavailableMessage: string;
};

export function MoviePreview(props: PreviewProps) {
  return <PlaybackPreview {...props} />;
}

export function PlaybackPreview({ heading, poster, watchHref, playback, quality, onQuality, series }: PreviewProps & { series?: SeriesLayout }) {
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const qualitySelect = useRef<HTMLSelectElement>(null);
  const [sample, setSample] = useState(false);
  const [size, setSize] = useState(1);
  const [color, setColor] = useState(colors[0].value);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [media, setMedia] = useState({ url: '', duration: 0, time: 0, playing: false });
  const source = previewSource(playback?.sources ?? [], quality);
  const playable = !!source && source.url !== failed;
  const settingsId = series ? 'series-settings' : 'movie-settings';
  const displayTitle = heading && catalogDisplayTitle(heading) === 'Body Problem 3' ? 'Body Problem 3' : heading;
  const { duration, time, playing } = media.url === source?.url ? media : { duration: 0, time: 0, playing: false };

  function syncVideo() {
    const element = video.current;
    if (!element || !source) return;
    setMedia({ url: source.url, duration: Number.isFinite(element.duration) ? element.duration : 0,
      time: element.currentTime, playing: !element.paused });
  }

  const settingsPanel = <section id={settingsId} className={series ? 'grid w-full content-start gap-5 rounded-2xl bg-[#111111] p-3 sm:gap-8 sm:p-6' : 'grid w-full max-w-lg justify-self-end gap-5 rounded-2xl bg-[#111111] p-3 sm:gap-8 sm:p-6'}>
    <h2 className="flex items-center gap-2 text-sm! font-normal!"><PlaybackIcon name="arrow" />تنظیمات پخش</h2>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-2"><span className="text-[#6927e8]"><PlaybackIcon name="globe" /></span>زبان و زیرنویس</span>
      <div className="flex rounded-lg bg-[#212121]">
        {[false, true].map(value => <button type="button" key={String(value)} aria-pressed={sample === value}
          className="cursor-pointer rounded-lg border-0 bg-transparent px-3 py-2 font-normal! text-white/60 aria-pressed:bg-[#5830e5] aria-pressed:text-white" onClick={() => setSample(value)}>
          {value ? 'زیرنویس فارسی' : 'بدون زیرنویس'}
        </button>)}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-2"><span className="text-[#6927e8]"><PlaybackIcon name="type" /></span>اندازه زیرنویس</span>
      <label dir="ltr" className="relative grid w-32 gap-1">
        <input type="range" min={0} max={2} value={size} aria-label="اندازه زیرنویس" aria-valuetext={sizes[size]}
          className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0" onChange={event => setSize(Number(event.target.value))} />
        <span aria-hidden="true" className="pointer-events-none relative mx-2 flex h-4 items-center justify-between rounded-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#c0a1ff]">
          <span className="absolute inset-x-0 h-1 rounded-full" style={{ background: `linear-gradient(to right, #5830e5 ${size * 50}%, #242424 ${size * 50}%)` }} />
          {sizes.map((label, index) => <span key={label} className={'relative size-2 rounded-full ' + (index <= size ? 'bg-[#5830e5]' : 'bg-[#242424]')} />)}
        </span>
        <span aria-hidden="true" dir="rtl" className="pointer-events-none flex flex-row-reverse justify-between">
          {sizes.map((label, index) => <span key={label} className={size === index ? undefined : 'text-white/60'}>{label}</span>)}
        </span>
      </label>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-2"><span className="text-[#6927e8]"><PlaybackIcon name="palette" /></span>رنگ زیرنویس</span>
      <div className="flex gap-1">
        {colors.map(item => <button key={item.value} type="button" aria-label={item.name} aria-pressed={color === item.value}
          onClick={() => setColor(item.value)} className="grid size-6 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0">
          <span className="size-3 rounded-full" style={{ backgroundColor: item.value }} />
        </button>)}
      </div>
    </div>
  </section>;

  return <>
    <section aria-label={series ? 'پیش‌نمایش و تنظیمات سریال' : 'پیش‌نمایش و تنظیمات فیلم'} className="mt-8 grid min-w-0 items-start gap-6 rounded-2xl bg-[#151515] p-3 sm:p-8 xl:mt-14 xl:grid-cols-[minmax(260px,3fr)_minmax(0,7fr)]">
      <aside className={'grid min-w-0 gap-5 rounded-2xl bg-[#181818] p-4 sm:p-8 xl:col-start-1 xl:row-start-1' + (series ? ' order-2 xl:order-none' : '')}>
        <h2 className="mb-2! flex items-center gap-2 text-lg! font-normal!"><PlaybackIcon name="gear" />مدیریت پخش</h2>
        <PlaybackSetting label="کیفیت پیش‌فرض" icon="hq" className="text-base [&_select]:[font-family:Arial,sans-serif]" inputRef={qualitySelect} value={String(quality)}
          onChange={onQuality} options={qualityOptions} />
        <h3 className="mb-0 mt-5 flex items-center gap-2 text-base font-normal"><PlaybackIcon name="play" />مدیریت پخش</h3>
        {series ? series.editionControl : <PlaybackSetting label="زبان و زیرنویس" value={sample ? 'fa' : 'off'} onChange={value => setSample(value === 'fa')}
          options={[{ value: 'off', label: 'بدون زیرنویس' }, { value: 'fa', label: 'زیرنویس فارسی' }]} />}
        <PlaybackSetting label="اندازه زیرنویس" value={String(size)} onChange={value => setSize(Number(value))}
          options={sizes.map((label, index) => ({ value: String(index), label }))} />
        <PlaybackSetting label="رنگ زیرنویس" value={color} onChange={setColor} swatch={color}
          options={colors.map(item => ({ value: item.value, label: item.name }))} />
        {series?.accessControls}
      </aside>

      <div className={'grid min-w-0 gap-6 xl:col-start-2 xl:row-start-1' + (series ? ' order-1 xl:order-none' : '')}>
        <div ref={stage} className="relative grid min-h-65 overflow-hidden rounded-2xl bg-[#111111] sm:aspect-5/3">
          {playable && <video ref={video} key={source.url} src={source.url} poster={poster} muted={muted} playsInline preload="metadata"
            aria-label={series ? 'پیش‌نمایش پخش سریال' : 'پیش‌نمایش پخش فیلم'} className="absolute inset-0 size-full object-contain" onTimeUpdate={syncVideo}
            onLoadedMetadata={syncVideo} onPlay={syncVideo} onPause={syncVideo} onError={() => setFailed(source.url)} />}
          <header dir="ltr" className="relative z-10 flex min-w-0 items-start justify-between gap-2 p-4 sm:p-6">
            <div className="flex min-w-0 items-center gap-2">
              <Link href={series ? '/playback?kind=series' : '/playback'} aria-label="بازگشت" className={movieControl}><PlaybackIcon name="back" /></Link>
              <h2 className="truncate text-lg! font-normal! sm:text-xl!"><bdi className="[&:dir(ltr)]:font-[Arial,sans-serif]">{displayTitle ?? 'پیش‌نمایش پخش'}</bdi></h2>
            </div>
            {series?.metadata && <p dir="rtl" className="my-auto ml-auto min-w-0 truncate border-l border-white/15 pl-3 text-right text-xs sm:text-sm"><bdi>{series.metadata}</bdi></p>}
            <a href={'#' + settingsId} aria-label="تنظیمات پخش" className={movieControl}><PlaybackIcon name="gear" /></a>
          </header>
          {series && !playable && <p role="status" className="pointer-events-none absolute inset-x-5 inset-y-16 grid place-items-center text-center text-sm text-white/65">
            {source?.url === failed && failed ? 'پخش پیش‌نمایش ممکن نشد.' : series.unavailableMessage}
          </p>}
          {sample && <p className="absolute inset-x-2 bottom-21 z-10 mx-auto w-fit rounded bg-black/65 px-3 py-1 text-center"
            style={{ color, fontSize: [14, 18, 22][size] }}>نمونهٔ زیرنویس فارسی</p>}
          <div dir="ltr" className="relative z-10 mx-2 mb-2 flex min-w-0 items-center gap-1 self-end rounded-full bg-[#191919] px-2 py-2 sm:mx-6 sm:mb-6 sm:gap-2 sm:px-4 sm:py-3">
            {playable || !watchHref ? <button type="button" className={movieControl} disabled={!playable}
              aria-label={playing ? 'مکث' : 'پخش'} onClick={() => {
                const element = video.current;
                if (element?.paused) void element.play().catch(() => source && setFailed(source.url));
                else element?.pause();
              }}><PlaybackIcon name={playing ? 'pause' : 'play'} /></button>
              : <a href={watchHref} target="_blank" rel="noopener noreferrer" className={movieControl} aria-label="باز کردن پخش‌کننده">
                <PlaybackIcon name="play" />
              </a>}
            <button type="button" className={movieControl} disabled={!playable} aria-label={muted ? 'وصل صدا' : 'قطع صدا'}
              onClick={() => setMuted(!muted)}><PlaybackIcon name={muted ? 'mute' : 'volume'} /></button>
            <time className="shrink-0 text-[10px] tabular-nums sm:text-xs">{formatTime(time)}</time>
            <input type="range" aria-label="موقعیت پخش" min={0} max={duration || 1} step="any" value={time} disabled={!duration}
              onChange={event => { if (video.current) video.current.currentTime = Number(event.target.value); }}
              style={{ background: 'linear-gradient(to right, #872fe8 ' + (duration ? 100 * time / duration : 0) + '%, #46464f 0)' }}
              className="h-2 min-w-0 flex-1 appearance-none rounded-full accent-[#872fe8] enabled:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-2" />
            <time className="shrink-0 text-[10px] tabular-nums sm:text-xs">{formatTime(duration)}</time>
            {series && <a href="#series-episodes" aria-label="تمامی قسمت‌ها" className={movieControl}><PlaybackIcon name="episodes" /></a>}
            <button type="button" className={movieControl} aria-label="کیفیت پخش" onClick={() => qualitySelect.current?.focus()}><PlaybackIcon name="hq" /></button>
            <button type="button" className={movieControl} aria-label="تمام صفحه" onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
              else void stage.current?.requestFullscreen?.().catch(() => {});
            }}><PlaybackIcon name="fullscreen" /></button>
          </div>
        </div>

        {series ? <div className="grid min-w-0 gap-6 sm:grid-cols-2">{series.catalog}{settingsPanel}</div> : settingsPanel}
      </div>
    </section>
  </>;
}
