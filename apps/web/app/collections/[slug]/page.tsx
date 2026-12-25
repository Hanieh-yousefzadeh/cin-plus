import { HomeHeader } from '../../../components/home-header';
import { HomeFooter } from '../../../components/home-footer';
import { PublicCollection, type CollectionSearchParams } from '../../../features/collections/public-collection';

export default async function CollectionPage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: CollectionSearchParams;
}) {
  const { slug } = await params;
  return <>
    <HomeHeader />
    <main className="mx-auto max-w-360 px-4 pb-12 pt-5 sm:px-8 lg:pt-14">
      <PublicCollection slug={slug} searchParams={searchParams} />
    </main>
    <HomeFooter />
  </>;
}
