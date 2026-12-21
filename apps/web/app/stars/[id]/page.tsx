import { Suspense } from 'react';
import { HomeFooter } from '../../../components/home-footer';
import { HomeHeader } from '../../../components/home-header';
import { StarProfile } from '../../../features/stars/profile';

export const metadata = { title: 'آثار ستاره | CIN+' };

export default function StarProfilePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  return <>
    <HomeHeader />
    <main dir="rtl" className="mx-auto min-h-[70svh] max-w-360 px-4 pb-24 pt-8 sm:px-8 lg:pt-12">
      <Suspense fallback={<p role="status">در حال دریافت اطلاعات…</p>}>
        <StarProfile params={params} searchParams={searchParams} />
      </Suspense>
    </main>
    <HomeFooter />
  </>;
}
