import { Suspense } from 'react';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';
import { Movies, type MovieQuery } from '../../features/catalog/movies';

export const metadata = { title: 'فیلم‌ها | CIN+' };

export default async function MoviesPage({ searchParams }: { searchParams: Promise<MovieQuery> }) {
  const query = await searchParams;
  return <>
    <HomeHeader />
    <main className="mx-auto min-h-[70svh] max-w-360 px-4 pb-24 pt-8 sm:px-8 lg:pt-12">
      <div className="mx-auto max-w-7xl">
        <Suspense fallback={<p role="status">در حال دریافت فیلم‌ها…</p>}>
          <Movies query={query} />
        </Suspense>
      </div>
    </main>
    <HomeFooter />
  </>;
}
