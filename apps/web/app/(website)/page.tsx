import { homepageCollections, homepageCollectionOrder } from '../../../../shared/homepage-collections';
import { apiUrl, loadHomepage, loadRecentShelf, type Card } from '../../features/homepage/api';
import { Artwork } from '../../features/homepage/artwork';
import { Hero } from '../../features/homepage/hero';
import { RecentShelf } from '../../features/homepage/recent-movies';
import { CollectionBanner } from '../../features/homepage/collection-banner';
import { BridgertonBanner } from '../../features/homepage/bridgerton-banner';
import { Stars } from '../../features/homepage/stars';
import { ComingSoon } from '../../features/homepage/coming-soon';
import { MovieLink } from '../../features/catalog/movie-link';

const recentMoviesTitle = 'فیلم‌های به‌روز شده';
const recentSeriesTitle = 'سریال‌های به‌روز شده';

function Shelf({ title, items }: { title: string; items: Card[] }) {
  if (items.length === 0) return null;
  return <section>
    <h2 className="mb-5 wrap-anywhere text-lg font-medium lg:mb-10 lg:text-xl">{title}</h2>
    <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-6">
      {items.map(item => <li key={item.id} className="min-w-0">
        <MovieLink path={item.path}>
        <div className="relative aspect-3/4 overflow-hidden rounded-xl">
          <Artwork src={item.imageKey ? '/assets/items/' + item.id : undefined}
            sizes="(min-width: 1280px) 200px, (min-width: 768px) 25vw, 50vw" />
        </div>
        <p className="mt-3 wrap-anywhere text-center text-sm"><bdi>{item.title}</bdi>{item.year && <span className="ms-2 text-neutral-400">{item.year}</span>}</p>
        </MovieLink>
      </li>)}
    </ul>
  </section>;
}

async function loadCollectionBanner(slug: typeof homepageCollectionOrder[number]) {
  try {
    const response = await fetch(apiUrl('/catalog/collections/' + slug + '?limit=1'), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return undefined;
    const data: { collection?: { id: string; bannerKey: string | null; homepageBannerVisible: boolean } } = await response.json();
    if (data.collection?.homepageBannerVisible === false) return { visible: false };
    if (data.collection?.bannerKey) return { visible: true, image: '/assets/collections/' + data.collection.id };
  } catch {
    return undefined;
  }
}

export default async function Home() {
  const [data, recentMovies, recentSeries, marvelBanner, bridgertonBanner] = await Promise.all([
    loadHomepage(), loadRecentShelf('movie'), loadRecentShelf('series'),
    loadCollectionBanner(homepageCollections.marvel), loadCollectionBanner(homepageCollections.bridgerton),
  ]);
  const hasContent = recentMovies?.length || recentSeries?.length || (data && (data.slider.length || data.stars.length || data.recommendations.length || data.comingSoon?.length
    || data.sections.some(section => section.items.length)));
  return <>

    <main className="mx-auto max-w-360 space-y-12 px-4 pb-12 pt-5 sm:space-y-16 sm:px-8 lg:space-y-26 lg:pt-14">
      {!data && <section role="alert" className="mx-auto max-w-7xl rounded-xl bg-[#2f2f31] p-6">
        <h1 className="text-xl font-bold">دریافت محتوای صفحهٔ اصلی ممکن نشد</h1>
        <p className="my-4">لطفاً دوباره تلاش کنید.</p>
        <form action="/" method="get"><button className="inline-block cursor-pointer rounded-lg bg-[#5b34e7] px-4 py-2">تلاش دوباره</button></form>
      </section>}
      {data && !hasContent && <p role="status" className="mx-auto max-w-7xl">هنوز محتوایی برای صفحهٔ اصلی منتشر نشده است.</p>}
      {data && <Hero items={data.slider} />}
      <div className="mx-auto max-w-7xl"><RecentShelf items={recentMovies} title={recentMovies?.[0]?.shelfTitle ?? recentMoviesTitle} kind="movie" /></div>
      {marvelBanner?.visible !== false && <CollectionBanner image={marvelBanner?.image} />}
      <div className="mx-auto max-w-7xl"><RecentShelf items={recentSeries} title={recentSeries?.[0]?.shelfTitle ?? recentSeriesTitle} kind="series" /></div>
      {bridgertonBanner?.visible !== false && <BridgertonBanner image={bridgertonBanner?.image} />}
      {data && <div className="mx-auto max-w-7xl space-y-12 sm:space-y-16 lg:space-y-26">
        {data.sections
          .map(section => <Shelf key={section.id} title={section.title} items={section.items} />)}
        <Stars people={data.stars} />
        <RecentShelf title="پیشنهادی" items={data.recommendations} kind="recommendations" />
        {data.comingSoon?.length ? <ComingSoon items={data.comingSoon} /> : null}
      </div>}
    </main>

  </>;
}
