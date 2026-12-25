import { Suspense } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';
import { Movies, type MovieQuery } from './movies';
import { catalogGenres } from './catalog-genres';

export type CatalogMode = 'genre' | 'imdb' | 'popular';
export type CatalogConstraint = { mode: CatalogMode; path: string; genre?: string; caption: string; heading?: string };

export function CatalogDestination({ kind, mode, genre, query }: {
  kind: 'movie' | 'series'; mode?: CatalogMode; genre?: string; query: MovieQuery;
}) {
  const pathname = kind === 'movie' ? '/movies' : '/series';
  const label = kind === 'movie' ? 'فیلم‌ها' : 'سریال‌ها';
  let constraint: CatalogConstraint | undefined;
  if (mode === 'genre') {
    const entry = catalogGenres.find(([slug, label]) => genre === slug || genre === label);
    if (!entry) notFound();
    const [slug, name] = entry;
    const path = pathname + '/genre/' + slug;
    if (genre !== slug) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (typeof value === 'string') params.set(key, value);
      }
      permanentRedirect(params.size ? path + '?' + params : path);
    }
    constraint = { mode, path, genre: name, caption: name };
  } else if (mode) {
    constraint = mode === 'imdb' ? {
      mode, path: pathname + '/top-250', caption: '۲۵۰ برتر',
      heading: kind === 'movie' ? '۲۵۰ فیلم برتر' : '۲۵۰ سریال برتر',
    } : { mode, path: pathname + '/most-popular', caption: 'پرطرفدارترین', heading: 'پرطرفدارترین ' + label };
  }
  return <>
    <HomeHeader />
    <main className="mx-auto min-h-[70svh] max-w-360 px-4 pb-24 pt-8 sm:px-8 lg:pt-12">
      <div className="mx-auto max-w-7xl">
        <Suspense fallback={<p role="status">در حال دریافت {label}…</p>}>
          <Movies query={query} pathname={pathname} constraint={constraint} />
        </Suspense>
      </div>
    </main>
    <HomeFooter />
  </>;
}
