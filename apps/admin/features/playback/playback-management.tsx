'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { isPlaybackQuality, playbackQualities, type PlaybackKind, type PlaybackQuality } from '../../../../shared/playback-settings';
import { Icon, SidebarIcon } from '../../components/icon';
import { savePlaybackQuality } from './actions';
import { MoviePreview } from './movie-preview';
import type { PreviewMedia } from './playback-controls';
import type { SeriesCatalog } from './series-episodes';
import { SeriesPreview } from './series-preview';

type Props = SeriesCatalog & {
  kind: PlaybackKind; username?: string;
  heading?: string; episodeTitle?: string; poster?: string; watchHref?: string;
  playback: PreviewMedia | null;
  savedQuality?: PlaybackQuality | null;
};

const tab = 'rounded-lg px-4 py-2 text-base focus-visible:outline-2 focus-visible:outline-[#a879ee]';

export function PlaybackManagement(props: Props) {
  const { kind, username, playback } = props;
  const [quality, setQuality] = useState<PlaybackQuality>(props.savedQuality ?? playbackQualities[0]);
  const [savedQuality, setSavedQuality] = useState(props.savedQuality);
  const [feedback, setFeedback] = useState<'saved' | 'failed'>();
  const [saving, startSave] = useTransition();
  function chooseQuality(value: string) {
    const next = Number(value);
    if (isPlaybackQuality(next)) {
      setQuality(next);
      setFeedback(undefined);
    }
  }
  function saveQuality() {
    startSave(async () => {
      setFeedback(undefined);
      const saved = await savePlaybackQuality(kind, quality);
      if (saved) setSavedQuality(quality);
      setFeedback(saved ? 'saved' : 'failed');
    });
  }
  return <div className="min-w-0 pb-12">
    {username && <header className="account"><span className="avatar"><Icon name="user" /></span><bdi>{username}</bdi></header>}
    <h1 className="flex items-center gap-2"><SidebarIcon name="play" size={24} />مدیریت پخش آنلاین</h1>
    <p className="mt-3 text-sm text-white/60">صفحهٔ پخش آنلاین فیلم و سریال</p>

    <nav aria-label="نوع محتوا" className="mt-8 flex gap-7 ">
      <Link href="/playback?kind=movies" aria-current={kind === 'movies' ? 'page' : undefined}
        className={tab + (kind === 'movies' ? ' bg-[#702bc7]' : ' hover:bg-white/10')}>فیلم</Link>
      <Link href="/playback?kind=series" aria-current={kind === 'series' ? 'page' : undefined}
        className={tab + (kind === 'series' ? ' bg-[#702bc7]' : ' hover:bg-white/10')}>سریال</Link>
    </nav>

    {kind === 'movies' ? <MoviePreview heading={props.heading} poster={props.poster} watchHref={props.watchHref}
      playback={playback} quality={quality} onQuality={chooseQuality} />
    : <SeriesPreview catalog={props} heading={props.heading} poster={props.poster} watchHref={props.watchHref}
      playback={playback} quality={quality} onQuality={chooseQuality} />}
    <div className="mt-8 flex flex-wrap items-center justify-end gap-4 sm:mt-14">
      {props.savedQuality === undefined && <p role="alert" className="text-sm text-red-300">دریافت کیفیت ذخیره‌شده ممکن نشد.</p>}
      {feedback === 'saved' && quality === savedQuality && <p role="status" className="text-sm">کیفیت پیش‌فرض ذخیره شد.</p>}
      {feedback === 'failed' && <p role="alert" className="text-sm text-red-300">ذخیرهٔ کیفیت انجام نشد. دوباره تلاش کنید.</p>}
      <button type="button" disabled={saving || props.savedQuality === undefined || quality === savedQuality} onClick={saveQuality}
        className="min-h-14 rounded-xl border-0 bg-[#5820dd] px-10 text-sm text-white disabled:opacity-60">
        {saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}
      </button>
    </div>
  </div>;
}
