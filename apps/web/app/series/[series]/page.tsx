import { notFound, permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import { HomeHeader } from '../../../components/home-header';
import { HomeFooter } from '../../../components/home-footer';
import { loadMovie, MovieDetails } from '../../../features/movies/movie-details';

const slugPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,99}$/u;

export default async function SeriesDetailsPage({ params, searchParams }: {
  params: Promise<{ series: string }>;
  searchParams: Promise<{ season?: string | string[] }>;
}) {
  const [{ series }, { season }] = await Promise.all([params, searchParams]);
  if (!slugPattern.test(series)) notFound();
  const initialSeason = typeof season === 'string' && slugPattern.test(season) ? season : undefined;
  const detail = await loadMovie(series, 'series').catch(() => undefined);
  if (detail === null) notFound();
  if (detail && 'redirect' in detail) permanentRedirect(detail.redirect + (
    initialSeason ? '?season=' + encodeURIComponent(initialSeason) : ''
  ));
  return <>
    <HomeHeader />
    <Suspense fallback={<p role="status" className="mx-auto max-w-7xl px-4 py-12">در حال دریافت جزئیات سریال…</p>}>
      <MovieDetails movie={detail} series={{ slug: series, initialSeason }} />
    </Suspense>
    <HomeFooter />
  </>;
}
