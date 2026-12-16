import type { Metadata } from 'next';
import { HomeHeader } from '../../../components/home-header';
import { CollectionBanner } from '../../../features/homepage/collection-banner';

export const metadata: Metadata = { title: 'CIN+ | مارول' };

export default function MarvelCollectionPage() {
  return (
    <>
      <HomeHeader />
      <main className="mx-auto max-w-360 px-4 pb-12 pt-5 sm:px-8 lg:pt-14">
        <CollectionBanner standalone />
      </main>
    </>
  );
}
