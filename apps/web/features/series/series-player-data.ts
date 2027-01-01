import { notFound, redirect } from 'next/navigation';
import { readPlaybackQuality, type PlaybackKind, type PlaybackQuality } from '../../../../shared/playback-settings';
import { apiUrl } from '../homepage/api';

const slug = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{M}\p{N}]+)*$/u;
const segment = (value: string) => {
  if (value.length > 100 || !slug.test(value)) notFound();
  return encodeURIComponent(value);
};

type Work = { id: string; title: string; year: number | null; hasTrailer?: boolean };
type Episode = { id: string; title: string; episodeNumber: number | null; runtimeMinutes: number | null; path: string };
export type PlayerContext = {
  id: string; title: string; subtitle: string; backHref: string; trailer: boolean;
  durationMinutes?: number | null;
  defaultQuality?: PlaybackQuality | null;
  season?: { number: number; episodes: { id: string; title: string; number: number | null; href: string }[] };
};

async function catalog<T>(path: string) {
  const response = await fetch(apiUrl(path), {
    cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error('Playback metadata unavailable.');
  return await response.json() as T;
}

async function loadDefaultQuality(kind: PlaybackKind) {
  try {
    const response = await fetch(apiUrl('/playback-settings'), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2000),
    });
    return response.ok ? readPlaybackQuality(await response.json(), kind) : null;
  } catch {
    return null;
  }
}

export async function loadTitlePlayer(category: 'movies' | 'series', value: string, trailer: boolean): Promise<PlayerContext> {
  const titlePath = '/' + category + '/' + segment(value);
  const [work, defaultQuality] = await Promise.all([
    catalog<Work>('/catalog' + titlePath),
    trailer ? null : loadDefaultQuality(category),
  ]);
  if (trailer && !work.hasTrailer) notFound();
  return { id: work.id, title: work.title, subtitle: trailer ? 'تریلر' : String(work.year ?? ''),
    backHref: titlePath, trailer, defaultQuality };
}

export async function loadEpisodePlayer(series: string, season: string, episode: string, edition?: string): Promise<PlayerContext> {
  const seriesPath = '/series/' + segment(series);
  const seasonPath = seriesPath + '/seasons/' + segment(season);
  const episodePath = seasonPath + '/episodes/' + segment(episode);
  const [work, selectedSeason, detail, defaultQuality] = await Promise.all([
    catalog<Work>('/catalog' + seriesPath),
    catalog<{ seasonNumber: number; episodes: Episode[] }>('/catalog' + seasonPath),
    catalog<{ id: string }>('/catalog' + episodePath),
    loadDefaultQuality('series'),
  ]);
  const episodes = selectedSeason.episodes;
  const index = episodes.findIndex(entry => entry.id === detail.id);
  if (index < 0) notFound();
  const selected = episodes[index];
  const href = (item?: Episode) => {
    if (!item || !/^\/catalog\/series\/[^/?#]+\/seasons\/[^/?#]+\/episodes\/[^/?#]+$/u.test(item.path)) return undefined;
    return item.path.slice('/catalog'.length) + (edition ? '?edition=' + encodeURIComponent(edition) : '');
  };
  const canonical = href(selected);
  if (canonical && canonical.split('?')[0] !== episodePath) redirect(canonical);
  const episodeLabel = selected.episodeNumber == null ? '' : 'قسمت ' + selected.episodeNumber;
  return {
    id: selected.id, title: work.title, trailer: false,
    defaultQuality,
    subtitle: ['فصل ' + selectedSeason.seasonNumber, episodeLabel, selected.title].filter(Boolean).join(' · '),
    durationMinutes: selected.runtimeMinutes,
    season: {
      number: selectedSeason.seasonNumber,
      episodes: episodes.flatMap(item => {
        const path = href(item);
        return path ? [{ id: item.id, title: item.title, number: item.episodeNumber, href: path }] : [];
      }),
    },
    backHref: seriesPath + '?season=' + segment(season) + '#episode-' + selected.id,
  };
}
