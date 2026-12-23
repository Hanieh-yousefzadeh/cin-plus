import { notFound, permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import { HomeHeader } from '../../../components/home-header';
import { HomeFooter } from '../../../components/home-footer';
import { loadMovie, MovieDetails } from '../../../features/movies/movie-details';

export default async function MoviePage({ params }: { params: Promise<{ movie: string }> }) {
  const { movie } = await params;
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,99}$/u.test(movie)) notFound();
  const detail = await loadMovie(movie).catch(() => undefined);
  if (detail === null) notFound();
  if (detail && 'redirect' in detail) permanentRedirect(detail.redirect);
  return <>
    <HomeHeader />
    <Suspense fallback={<p role="status" className="mx-auto max-w-7xl px-4 py-12">در حال دریافت جزئیات فیلم…</p>}>
      <MovieDetails movie={detail} />
    </Suspense>
    <HomeFooter />
  </>;
}
