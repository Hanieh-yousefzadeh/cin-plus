import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { readPlaybackQuality } from '../../../../../shared/playback-settings';
import { PlaybackManagement } from '../../../features/playback/playback-management';
import { adminSessionCookie, apiRequest, bearer, homepageArtwork, loadAdminCatalog, loadDashboard } from '../../../lib/server/api';

type Search = { kind?: string; q?: string; title?: string; season?: string; episode?: string; page?: string; search?: string };
type TitleDetail = { urls: { slug_key: string }[] };
type Season = { id: string; season_number: number; published_at: string | null; deleted_at: string | null; urls: TitleDetail['urls'] };
type Episode = { id: string; title: string; published_at: string | null; deleted_at: string | null; urls: TitleDetail['urls'];
  playable: { episode_number: number | null } | null };
type Delivery = { editions: { edition: string; masterUrl: string | null; downloads: { quality: number; url: string }[] }[] };
const allowedEditions = ['persian_dubbed', 'original_fa_burned'];

async function adminData<T>(path: string, token: string): Promise<T | null> {
  const response = await apiRequest(path, { headers: bearer(token) }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  return response?.ok ? await response.json().catch(() => null) : null;
}

function publicWatch(path: string) {
  try {
    const origin = new URL(process.env.CIN_WEB_BASE_URL ?? 'http://127.0.0.1:3001');
    if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/') return undefined;
    return new URL(path, origin).href;
  } catch {
    return undefined;
  }
}

async function playbackData(id: string) {
  const response = await apiRequest('/media/' + id).catch(() => null);
  const media: Delivery | null = response?.ok ? await response.json().catch(() => null) : null;
  const sources = (media?.editions ?? []).filter(item => allowedEditions.includes(item.edition)).flatMap(item =>
    item.downloads.flatMap(({ quality, url }) => {
      if (!response || !url.startsWith('/media/' + id + '/') || !url.endsWith('/video.mp4') || !Number.isInteger(quality)) return [];
      const target = new URL(url, response.url);
      return target.origin === new URL(response.url).origin ? [{ quality, url: target.href, edition: item.edition }] : [];
    }));
  const issue = response?.status === 401 || response?.status === 403 ? 'restricted'
    : response?.status === 404 || response?.ok ? 'missing' : 'unavailable';
  return { sources, issue };
}

export default function PlaybackPage({ searchParams }: { searchParams: Promise<Search> }) {
  return <Suspense fallback={<p role="status">در حال بارگیری مدیریت پخش…</p>}>
    <PlaybackRoute searchParams={searchParams} />
  </Suspense>;
}

async function PlaybackRoute({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const kind = params.kind === 'series' ? 'series' : 'movies';
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 250) : '';
  const page = params.search !== '1' && typeof params.page === 'string' && /^\d{1,5}$/.test(params.page)
    ? Math.max(1, Number(params.page)) : 1;
  const [catalog, dashboard, settings] = await Promise.all([
    loadAdminCatalog(token, kind, { q: query, status: 'published', genre: '', page }),
    loadDashboard(token, '30d', 'current'),
    adminData<Record<string, unknown>>('/playback-settings', token),
  ]);
  if (catalog.status === 'expired' || dashboard.status === 'expired') redirect('/login');
  const titles = catalog.status === 'ready' ? catalog.page.items : [];
  const title = titles.find(item => item.id === params.title) ?? titles[0];
  const [detail, seasonList] = title ? await Promise.all([
    adminData<TitleDetail>('/admin/catalog/items/' + title.id, token),
    kind === 'series' ? adminData<Season[]>('/admin/catalog/series/' + title.id + '/seasons', token) : [],
  ]) : [null, []];
  const seasons = (seasonList ?? []).filter(item => item.published_at && !item.deleted_at);
  const season = seasons.find(item => params.title === title?.id && item.id === params.season) ?? seasons[0];
  const episodeList = season ? await adminData<Episode[]>('/admin/catalog/seasons/' + season.id + '/episodes', token) : [];
  const episodes = (episodeList ?? []).filter(item => item.published_at && !item.deleted_at);
  const episode = episodes.find(item => params.season === season?.id && params.title === title?.id && item.id === params.episode) ?? episodes[0];
  const mediaId = kind === 'series' ? episode?.id : title?.id;
  const playback = mediaId ? await playbackData(mediaId) : null;
  const titleSlug = detail?.urls[0]?.slug_key;
  const seasonSlug = season?.urls[0]?.slug_key;
  const episodeSlug = episode?.urls[0]?.slug_key;
  const watch = titleSlug && (kind === 'movies'
    ? '/movies/' + encodeURIComponent(titleSlug) + '/watch'
    : seasonSlug && episodeSlug && '/series/' + encodeURIComponent(titleSlug) + '/seasons/' +
      encodeURIComponent(seasonSlug) + '/episodes/' + encodeURIComponent(episodeSlug));

  return <PlaybackManagement key={mediaId ?? kind} kind={kind} query={query}
    savedQuality={settings ? readPlaybackQuality(settings, kind) : undefined}
    username={dashboard.status === 'ready' ? dashboard.snapshot.admin.username : undefined}
    titles={titles.map(({ id, title }) => ({ id, label: title }))} title={title?.id}
    page={catalog.status === 'ready' ? catalog.page.page : 1}
    pageCount={catalog.status === 'ready' ? catalog.page.pageCount : 1}
    seasons={seasons.map(item => ({ id: item.id, label: 'فصل ' + item.season_number }))} season={season?.id}
    episodes={episodes.map(item => ({ id: item.id, label: item.title, number: item.playable?.episode_number }))} episode={episode?.id}
    catalogUnavailable={catalog.status !== 'ready' || seasonList === null || episodeList === null}
    heading={title?.title} episodeTitle={episode?.title}
    poster={title?.hasPoster ? homepageArtwork('item', title.id) : undefined}
    playback={playback} watchHref={watch ? publicWatch(watch) : undefined} />;
}
