'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MovieAuthPrompt } from '../movies/movie-auth-dialog';
import { control, formatTime, PlayerIcon, QualityMenu, VolumeControl } from './player-controls';
import { playerProxy } from './player-source';
import type { PlayerContext } from './series-player-data';
import { usePlayerPlayback } from './use-player-playback';

export function SeriesPlayer({ context, edition }: { context: PlayerContext; edition?: string }) {
  const { video, stage, source, delivery, fullscreenError, qualities, quality, ready, playing, buffering,
    error, current, duration, volume, muted, clickToPlay, pictureInPicture, full, videoEvents,
    retry, changeQuality, fullscreen, togglePictureInPicture, play, changeVolume, toggleMute,
    seekTo } = usePlayerPlayback(context, edition);
  const settingsPanel = useRef<HTMLElement>(null);
  const [settings, setSettings] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  useEffect(() => {
    if (settings && !full && window.matchMedia('(max-width: 639px)').matches) {
      settingsPanel.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [settings, full]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true); setLoginError('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch(playerProxy + '/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.get('username'), email: form.get('email'), password: form.get('password') }),
      });
      if (!response.ok) throw new Error('Login failed.');
      retry();
    } catch { setLoginError('ورود انجام نشد. دوباره تلاش کنید.'); }
    finally { setLoginBusy(false); }
  }

  const timeLimit = duration || (context.durationMinutes ?? 0) * 60;
  const seek = timeLimit ? Math.min(current / timeLimit, 1) * 100 : 0;
  const volumeLevel = muted ? 0 : volume;
  const editionLabel = source?.edition === 'original_fa_burned' ? 'زبان اصلی با زیرنویس فارسی'
    : source?.edition === 'persian_dubbed' ? 'دوبله فارسی' : undefined;

  const qualityMenu = <QualityMenu qualities={qualities} quality={quality} changeQuality={changeQuality} />;
  const volumeProps = { volumeLevel, disabled: !source, onVolumeChange: changeVolume };
  const settingsContent = <>
    {editionLabel && <p className="text-sm text-white/80">{editionLabel}</p>}
    {qualities.length > 0 && qualityMenu}
    <VolumeControl {...volumeProps} />
  </>;
  const message = error || delivery?.error;
  return <main className="min-h-dvh bg-[#1e1e1e] p-3 text-white sm:p-8 lg:p-12" lang="fa" dir="rtl">
    <div className="mx-auto max-w-7xl gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-6" dir="ltr">
      <div className="min-w-0">
        <section ref={stage} className="group relative min-w-0 overflow-hidden rounded-xl bg-[#151515] fullscreen:grid fullscreen:place-items-center fullscreen:rounded-none"
          aria-label="پخش‌کننده CIN+">
          <video ref={video} playsInline preload="auto" className="block aspect-video w-full bg-[#151515] object-contain sm:aspect-[1.95] group-fullscreen:h-dvh group-fullscreen:aspect-auto"
            {...videoEvents} />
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
              onClick={toggleMute}><PlayerIcon name={muted ? 'volume-x' : 'volume-2'} /></button>
            <bdi>{formatTime(current)}</bdi>
            <input type="range" min="0" max={timeLimit || 1} step="0.1" value={Math.min(current, timeLimit || 1)}
              aria-label="زمان پخش" disabled={!ready || !timeLimit}
              onChange={event => seekTo(Number(event.target.value))}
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
        <VolumeControl {...volumeProps} vertical />
      </aside>}
    </div>
  </main>;
}
