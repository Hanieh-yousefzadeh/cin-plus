import { HomeHeader } from '../components/home-header';
import Image from 'next/image';
import Link from 'next/link';
import { loadHomepage, loadRecentShelf, type Card } from '../features/homepage/api';
import { Artwork } from '../features/homepage/artwork';
import { Hero } from '../features/homepage/hero';
import { RecentShelf } from '../features/homepage/recent-movies';
import { CollectionBanner } from '../features/homepage/collection-banner';
import { BridgertonBanner } from '../features/homepage/bridgerton-banner';

const recentMoviesTitle = 'فیلم‌های به‌روز شده';
const recentSeriesTitle = 'سریال‌های به‌روز شده';

function Shelf({ title, items }: { title: string; items: Card[] }) {
  if (items.length === 0) return null;
  return <section>
    <h2 className="mb-5 wrap-anywhere text-lg font-medium lg:mb-10 lg:text-xl">{title}</h2>
    <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-6">
      {items.map(item => <li key={item.id} className="min-w-0">
        <div className="relative aspect-3/4 overflow-hidden rounded-xl">
          <Artwork src={item.imageKey ? '/assets/items/' + item.id : undefined}
            sizes="(min-width: 1280px) 200px, (min-width: 768px) 25vw, 50vw" />
        </div>
        <p className="mt-3 wrap-anywhere text-center text-sm"><bdi>{item.title}</bdi>{item.year && <span className="ms-2 text-neutral-400">{item.year}</span>}</p>
      </li>)}
    </ul>
  </section>;
}

function Wordmark() {
  return <Link href="/" aria-label="CIN+، صفحهٔ اصلی" className="shrink-0">
    <Image src="/cin-plus.svg" alt="" width={120} height={48} unoptimized className="h-auto w-24 sm:w-30" />
  </Link>;
}

export default async function Home() {
  const [data, recentMovies, recentSeries] = await Promise.all([loadHomepage(), loadRecentShelf('movie'), loadRecentShelf('series')]);
  const hasContent = recentMovies?.length || recentSeries?.length || (data && (data.slider.length || data.stars.length || data.recommendations.length
    || data.sections.some(section => section.items.length)));
  return <>
    <HomeHeader />

    <main className="mx-auto max-w-360 space-y-12 px-4 pb-12 pt-5 sm:space-y-16 sm:px-8 lg:space-y-26 lg:pt-14">
      {!data && <section role="alert" className="mx-auto max-w-7xl rounded-xl bg-[#2f2f31] p-6">
        <h1 className="text-xl font-bold">دریافت محتوای صفحهٔ اصلی ممکن نشد</h1>
        <p className="my-4">لطفاً دوباره تلاش کنید.</p>
        <form action="/" method="get"><button className="inline-block rounded-lg bg-[#5b34e7] px-4 py-2">تلاش دوباره</button></form>
      </section>}
      {data && !hasContent && <p role="status" className="mx-auto max-w-7xl">هنوز محتوایی برای صفحهٔ اصلی منتشر نشده است.</p>}
      {data && <Hero items={data.slider} />}
      <div className="mx-auto max-w-7xl"><RecentShelf items={recentMovies} title={recentMoviesTitle} kind="movie" /></div>
      <CollectionBanner />
      <div className="mx-auto max-w-7xl"><RecentShelf items={recentSeries} title={recentSeriesTitle} kind="series" /></div>
      <BridgertonBanner />
      {data && <div className="mx-auto max-w-7xl space-y-12 sm:space-y-16 lg:space-y-26">
        {data.sections.filter(section => section.title !== recentMoviesTitle && section.title !== recentSeriesTitle)
          .map(section => <Shelf key={section.id} title={section.title} items={section.items} />)}
        {data.stars.length > 0 && <section>
          <h2 className="mb-5 text-xl font-bold">ستارگان</h2>
          <ul className="grid grid-cols-3 gap-4 sm:grid-cols-5 lg:grid-cols-9">
            {data.stars.map(person => <li key={person.id} className="min-w-0 text-center">
              <div className="relative mx-auto aspect-square max-w-28 overflow-hidden rounded-full">
                <Artwork src={person.imageKey ? '/assets/people/' + person.id : undefined} sizes="112px" />
              </div>
              <p className="mt-3 wrap-anywhere text-sm"><bdi>{person.firstName} {person.lastName}</bdi></p>
            </li>)}
          </ul>
        </section>}
        <Shelf title="پیشنهادی" items={data.recommendations} />
      </div>}
    </main>

    <footer className="mx-auto flex max-w-344 flex-wrap items-center gap-x-8 gap-y-3 border-t border-white/10 px-4 py-6 sm:px-8">
      <Wordmark />
      <span aria-disabled="true" className="text-sm text-neutral-400">تماس با ما</span>
      <span aria-disabled="true" className="text-sm text-neutral-400">دربارهٔ ما</span>
    </footer>
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-[24svh] bg-[linear-gradient(to_top,rgb(77_38_167/16%),transparent)]" />
  </>;
}
