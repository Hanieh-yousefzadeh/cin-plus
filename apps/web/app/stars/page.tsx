import { Suspense } from 'react';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';
import { StarsDirectory } from '../../features/stars/directory';

export const metadata = { title: 'ستارگان | CIN+' };

export default async function StarsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  return <>
    <HomeHeader />
    <main className="mx-auto min-h-[70svh] max-w-360 px-4 pb-24 pt-8 sm:px-8 lg:pt-12">
      <div className="mx-auto max-w-7xl">
        <Suspense fallback={<p role="status">در حال دریافت ستارگان…</p>}>
          <StarsDirectory query={query} />
        </Suspense>
      </div>
    </main>
    <HomeFooter />
  </>;
}
