import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import { HomeHeader } from '../../../components/home-header';
import { apiUrl } from '../../../features/homepage/api';
import { PublicCollection, type CollectionCard, type CollectionSearchParams } from '../../../features/collections/public-collection';
import { Artwork } from '../../../features/homepage/artwork';
import { bridgertonArtwork, bridgertonDescription } from '../../../features/homepage/bridgerton-banner';

export const metadata: Metadata = { title: 'CIN+ | Bridgerton' };

type Season = { id: string; seasonNumber: number; imageKey: string | null; path: string };

async function loadSeasons(item: CollectionCard): Promise<Season[]> {
  if (!/^\/catalog\/series\/[^/?#]+$/u.test(item.path)) throw new Error('Unexpected series path.');
  const series = await fetch(apiUrl(item.path), {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!series.ok) throw new Error('Series lookup failed.');
  const data = await series.json() as { id: string; seasons: Season[] };
  if (data.id !== item.id || data.seasons.some(season => !season.path.startsWith(item.path + '/seasons/')
    || !/^\/catalog\/series\/[^/?#]+\/seasons\/[^/?#]+$/u.test(season.path))) {
    throw new Error('Unexpected season path.');
  }
  return data.seasons;
}

async function BridgertonSeasons({ item }: { item: CollectionCard }) {
  const seasons = await loadSeasons(item).catch(() => undefined);
  if (!seasons) return <p className="mt-9" role="alert">دریافت فصل‌های بریجرتون ممکن نشد.</p>;
  if (!seasons.length) return <p className="mt-9" role="status">هنوز فصلی برای نمایش وجود ندارد.</p>;

  return <section className="mx-auto mt-9 max-w-7xl" aria-label="فصل‌های بریجرتون">
    <ul className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
      {seasons.map(season => <li key={season.id} className="min-w-0">
        <Link href={season.path.slice('/catalog'.length)}
          className="block cursor-pointer rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a879ee]">
          <div className="relative aspect-194/250 overflow-hidden rounded-2xl">
            <Artwork src={season.imageKey ? '/assets/seasons/' + season.id : undefined} sizes="(min-width: 1024px) 25vw, 50vw" />
          </div>
          <p className="western-digits mt-3 text-center">فصل {season.seasonNumber}</p>
        </Link>
      </li>)}
    </ul>
  </section>;
}

export default function BridgertonCollectionPage({ searchParams }: { searchParams: CollectionSearchParams }) {
  return (
    <>
      <HomeHeader />
      <main className="mx-auto max-w-360 px-4 pb-12 pt-5 sm:px-8 lg:pt-14">
        <section className="mx-auto max-w-7xl" aria-labelledby="collection-heading">
          <Image
            src={bridgertonArtwork}
            alt=""
            width={2566}
            height={790}
            className="h-auto w-full"
            unoptimized
          />
          <div className="mt-6 grid max-w-xl gap-3 text-right sm:mt-8">
            <h1 id="collection-heading" className="text-right text-2xl font-bold text-[#fff3f5] sm:text-4xl" lang="en" dir="ltr">
              BRIDGERTON
            </h1>
            <p className="text-sm leading-loose text-white sm:text-base">{bridgertonDescription}</p>
          </div>
        </section>
        <Suspense fallback={<p className="mt-9" role="status">در حال دریافت آثار مجموعه…</p>}>
          <PublicCollection slug="bridgerton" branded searchParams={searchParams}
            renderItems={items => items.length === 1 && items[0].kind === 'series' ? <BridgertonSeasons item={items[0]} /> : undefined} />
        </Suspense>
      </main>
    </>
  );
}
