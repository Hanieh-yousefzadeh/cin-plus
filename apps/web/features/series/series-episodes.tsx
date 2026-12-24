'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Edition } from '../movies/movie-detail-view';
import { MovieDownloads, type MediaGate } from '../movies/movie-downloads';
import { loadSeason, type Episode, type Season } from './series-episodes-data';

export type SeriesSeasons = { slug: string; seasons: Season[]; initialSeason?: string };
export type EpisodeDelivery = (id: string, signal?: AbortSignal) =>
Promise<{ editions: Edition[]; gate: MediaGate }>;
type MediaProps = {
  signedIn: boolean | null;
  loadMedia: EpisodeDelivery;
  openSignIn: () => void;
};

const number = new Intl.NumberFormat('fa-IR');

function EpisodeCard({ episode, signedIn, loadMedia, openSignIn }: MediaProps & { episode: Episode }) {
  const router = useRouter();
  const [delivery, setDelivery] = useState<{ editions: Edition[]; gate: MediaGate } | null>(null);
  const [failed, setFailed] = useState(false);
  const requiresSignIn = signedIn === false && episode.access === 'subscription';
  const anchor = 'episode-' + episode.id;

  useEffect(() => {
    if (location.hash === '#' + anchor) document.getElementById(anchor)?.scrollIntoView();
  }, [anchor]);

  useEffect(() => {
    if (signedIn === null || requiresSignIn) return;
    const controller = new AbortController();
    void loadMedia(episode.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setDelivery(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [episode.id, loadMedia, requiresSignIn, signedIn]);

  const deliveredMs = delivery?.editions.flatMap(edition => edition.downloads)
    .map(download => Number(download.durationMs)).find(value => Number.isFinite(value) && value > 0);
  const minutes = episode.runtimeMinutes ?? (deliveredMs ? Math.max(1, Math.round(deliveredMs / 60_000)) : null);

  return <li id={anchor} className="scroll-mt-44 space-y-4 rounded-xl border border-white/10 bg-[#20201f] p-4 sm:p-6">
    <header className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
      <h3 className="flex flex-wrap gap-x-3 font-medium">
        {episode.episodeNumber != null && <span>قسمت {number.format(episode.episodeNumber)}</span>}
        <bdi className="min-w-0 wrap-anywhere">{episode.title || (episode.episodeNumber == null ? 'قسمت' : '')}</bdi>
      </h3>
      <span className="text-sm text-white/70">{minutes != null ? number.format(minutes) + ' دقیقه' : 'زمان نامشخص'}</span>
    </header>
    <MovieDownloads episode editions={delivery?.editions ?? null} error={failed}
      access={episode.access} gate={requiresSignIn ? 'sign-in' : delivery?.gate ?? null}
      openPlayer={url => {
        const edition = delivery?.editions.find(item => item.masterUrl === url)?.edition;
        const path = 'path' in episode ? episode.path : undefined;
        if (edition && typeof path === 'string' && /^\/catalog\/series\/[^/?#]+\/seasons\/[^/?#]+\/episodes\/[^/?#]+$/u.test(path)) {
          router.push(path.slice('/catalog'.length) + '?edition=' + encodeURIComponent(edition));
        }
      }} openSignIn={openSignIn} />
  </li>;
}

function SeasonEpisodes({ slug, season, ...media }: MediaProps & { slug: string; season: Season }) {
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const seasonSlug = decodeURIComponent(season.path.split('/').at(-1) ?? '');
    void loadSeason(slug, seasonSlug).then(items => {
      if (active) setEpisodes(items);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [slug, season.path]);

  if (failed) return <p role="alert" className="text-white/70">دریافت قسمت‌های فصل ممکن نشد.</p>;
  if (!episodes) return <p role="status" className="text-white/70">در حال دریافت قسمت‌ها…</p>;
  if (!episodes.length) return <p role="status" className="text-white/70">هنوز قسمتی برای نمایش وجود ندارد.</p>;
  return <>
    <p role="status" className="text-sm">قسمت‌ها <span className="text-[#e7c322]">{number.format(episodes.length)}</span></p>
    <ol className="space-y-4">
      {episodes.map(episode => <EpisodeCard key={episode.id + ':' + media.signedIn} episode={episode} {...media} />)}
    </ol>
  </>;
}

export function SeriesEpisodes({ series, ...media }: MediaProps & { series: SeriesSeasons }) {
  const [selectedId, setSelectedId] = useState(() =>
    series.seasons.find(season => season.path.endsWith('/' + encodeURIComponent(series.initialSeason ?? '')))?.id
    ?? series.seasons[0]?.id);
  const selected = series.seasons.find(season => season.id === selectedId) ?? series.seasons[0];
  if (!selected) return <p role="status" className="text-white/70">هنوز فصلی برای نمایش وجود ندارد.</p>;

  return <div className="space-y-4">
    <div role="group" aria-label="انتخاب فصل" className="flex flex-wrap gap-2 sm:gap-3">
      {series.seasons.map(season => <button key={season.id} type="button" aria-pressed={selected.id === season.id}
        onClick={() => setSelectedId(season.id)}
        className="cursor-pointer rounded-lg border border-white/15 bg-[#191921] px-4 py-2 hover:border-[#a879ee] focus-visible:outline-[#a879ee] aria-pressed:border-[#e7c322] aria-pressed:text-[#e7c322]">
        فصل {number.format(season.seasonNumber)}
      </button>)}
    </div>
    <SeasonEpisodes key={selected.id} slug={series.slug} season={selected} {...media} />
  </div>;
}
