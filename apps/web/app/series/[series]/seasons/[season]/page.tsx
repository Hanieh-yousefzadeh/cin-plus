import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HomeHeader } from '../../../../../components/home-header';
import { apiUrl } from '../../../../../features/homepage/api';

export const metadata: Metadata = { title: 'قسمت‌های فصل | CIN+' };

type Season = { seasonNumber: number; episodes: { id: string; kind: string; title: string; year: number | null }[] };

export default async function SeasonPage({ params }: { params: Promise<{ series: string; season: string }> }) {
  const { series, season } = await params;
  const slug = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,99}$/u;
  if (!slug.test(series) || !slug.test(season)) notFound();
  const path = `/catalog/series/${encodeURIComponent(series)}/seasons/${encodeURIComponent(season)}`;
  const result = await fetch(apiUrl(path), {
    cache: 'no-store', signal: AbortSignal.timeout(8000), redirect: 'follow',
  }).then(async response => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Season lookup failed.');
    return await response.json() as Season;
  }).catch(() => undefined);
  if (result === null) notFound();

  return <>
    <HomeHeader />
    <main className="mx-auto max-w-360 px-4 pb-12 pt-5 sm:px-8 lg:pt-14" dir="rtl" lang="fa">
      {!result ? <p role="alert">دریافت قسمت‌های فصل ممکن نشد.</p> : <>
        <h1 className="western-digits mb-5 text-2xl font-bold">قسمت‌های فصل {result.seasonNumber}</h1>
        {result.episodes.length === 0 ? <p role="status">هنوز قسمتی برای نمایش وجود ندارد.</p> :
          <ol className="grid gap-3 sm:grid-cols-2">
            {result.episodes.map(episode => <li key={episode.id}
              className="min-w-0 wrap-anywhere rounded-xl border border-white/15 bg-[#191a25] p-4">
              <bdi>{episode.title}</bdi>
              {episode.year != null && <span className="western-digits ms-2 text-sm text-neutral-300">{episode.year}</span>}
            </li>)}
          </ol>}
      </>}
    </main>
  </>;
}
