import type { Metadata } from 'next';
import Image from 'next/image';
import { HomeHeader } from '../../../components/home-header';
import { bridgertonArtwork, bridgertonDescription } from '../../../features/homepage/bridgerton-banner';

export const metadata: Metadata = { title: 'CIN+ | Bridgerton' };

export default function BridgertonCollectionPage() {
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
      </main>
    </>
  );
}
