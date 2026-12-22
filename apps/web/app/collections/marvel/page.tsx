import { Suspense } from 'react';
import type { Metadata } from 'next';
import { loadLegacyMarvelPage } from '../../../features/collections/marvel-movies';
import { PublicCollection, type CollectionSearchParams } from '../../../features/collections/public-collection';
import { HomeHeader } from '../../../components/home-header';
import { CollectionBanner } from '../../../features/homepage/collection-banner';

export const metadata: Metadata = { title: 'CIN+ | مارول' };

export default function MarvelCollectionPage({ searchParams }: { searchParams: CollectionSearchParams }) {
  return (
    <>
      <HomeHeader />
      <main className="mx-auto max-w-360 px-4 pb-12 pt-5 sm:px-8 lg:pt-14">
        <CollectionBanner standalone />
        <Suspense fallback={<p className="mt-9" role="status">در حال دریافت آثار مجموعه…</p>}>
          <PublicCollection slug="marvel" title="مارول" searchParams={searchParams} fallback={loadLegacyMarvelPage} />
        </Suspense>
      </main>
    </>
  );
}
