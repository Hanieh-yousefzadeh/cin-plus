import { cookies } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { homepageCollectionOrder, homepageCollections } from '../../../../../shared/homepage-collections';
import { BridgertonBanner } from '../../../../web/features/homepage/bridgerton-banner';
import { CollectionBanner } from '../../../../web/features/homepage/collection-banner';
import { Icon, SidebarIcon } from '../../../components/icon';
import { CollectionEditor } from '../../../features/homepage/collection-editor';
import { HomepageEditor } from '../../../features/homepage/homepage-editor';
import { HomepageStars } from '../../../features/homepage/homepage-stars';
import { adminSessionCookie, homepageArtwork, homepageCollectionBanner, loadAdminHomepage, loadDashboard,
  loadHomepageCollections, loadHomepagePreview } from '../../../lib/server/api';

const panel = 'rounded-2xl bg-[#181818] p-4 sm:p-6 lg:p-10';
const collectionArt = {
  [homepageCollections.marvel]: { title: 'مارول', Banner: CollectionBanner },
  [homepageCollections.bridgerton]: { title: 'بریجرتون', Banner: BridgertonBanner },
} as const;

function PreviewShelf({ title, items }: {
  title: string; items: { id: string; title: string; image?: string }[] | null;
}) {
  return <section className={panel + ' grid gap-6'}>
    <h2>{title}</h2>
    {items?.length ? <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(item => <li key={item.id} className="min-w-0 rounded-2xl border border-white/20 p-3">
        <div className="relative aspect-2/1 overflow-hidden rounded-xl bg-[#202229]">
          {item.image && <Image src={item.image} alt="" fill unoptimized sizes="25vw" className="object-cover" />}
        </div>
        <div className="mt-3 wrap-anywhere"><bdi>{item.title}</bdi></div>
      </li>)}
    </ul> : <p className="text-sm text-white/65">{items ? 'محتوایی یافت نشد.' : 'دریافت اطلاعات ممکن نشد.'}</p>}
  </section>;
}

export default function AdminHomepagePage() {
  return <Suspense fallback={<p role="status">در حال دریافت تنظیمات صفحه اصلی…</p>}><HomepageContent /></Suspense>;
}

async function HomepageContent() {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const [config, preview, collections, dashboard] = await Promise.all([
    loadAdminHomepage(token), loadHomepagePreview(token), loadHomepageCollections(token),
    loadDashboard(token, '30d', 'current'),
  ]);
  if ([config, collections, dashboard].some(result => result.status === 'expired')) redirect('/login');
  const homepage = preview.status === 'ready' ? preview.data : null;
  const collectionBySlug = new Map(collections.status === 'ready' ? collections.data.collections.map(collection => [collection.slug, collection]) : []);
  const coverPreviews = homepageCollectionOrder.flatMap(slug => {
    const collection = collectionBySlug.get(slug);
    if (!collection?.publishedAt) return [];
    const { title, Banner } = collectionArt[slug];
    return [{ id: collection.id, slug, title, artwork: <Banner preview />, revision: collection.revision,
      visible: collection.homepageBannerVisible,
      image: collection.bannerKey ? homepageCollectionBanner(collection.id) : undefined }];
  });
  const cards = (items: { id: string; title: string; imageKey: string | null }[]) =>
    items.map(item => ({ id: item.id, title: item.title, image: item.imageKey ? homepageArtwork('item', item.id) : undefined }));
  const rows = (items: NonNullable<typeof homepage>['slider']) => items.map(item => ({
    id: item.id, title: item.title, kind: item.kind,
    backdrop: homepageArtwork('backdrop', item.id),
    image: item.imageKey ? '/api/admin/catalog/poster/' + item.id : undefined,
  }));

  return <div className="min-w-0 pb-12">
    <header className="account"><span className="avatar"><Icon name="user" /></span>
      <bdi>{dashboard.status === 'ready' ? dashboard.snapshot.admin.username : 'مدیر سین‌پلاس'}</bdi>
    </header>
    <h1 className="flex items-center gap-2"><SidebarIcon name="home" size={24} />مدیریت صفحه اصلی</h1>
    <div className="mt-3 text-sm text-white/60">بنرها، بخش‌ها</div>
    <div className="mt-5 grid gap-6 lg:gap-10">
      {!homepage && <div role="alert" className="rounded-xl bg-[#212121] p-4">پیش‌نمایش عمومی در دسترس نیست.</div>}
      {config.status === 'ready'
        ? <HomepageEditor section="slider" initialIds={config.data.slider} cards={rows(homepage?.slider ?? [])} previewReady={Boolean(homepage)} />
        : <div role="alert" className={panel}>دریافت تنظیمات صفحه اصلی ممکن نشد. <Link className="underline" href="/homepage">تلاش دوباره</Link></div>}
      {collections.status === 'ready' ? <CollectionEditor collections={coverPreviews} /> :
      <section aria-labelledby="homepage-collections-heading" className="grid gap-6">
        <h2 id="homepage-collections-heading">بنر کالکشن</h2>
        <p role="alert" className="text-sm text-white/65">دریافت مجموعه‌ها ممکن نشد.</p>
      </section>}
      {config.status === 'ready' && <HomepageEditor section="recommendations" initialIds={config.data.recommendations}
        cards={rows(homepage?.recommendations ?? [])} previewReady={Boolean(homepage)} />}
      {homepage?.sections.map(section => <PreviewShelf key={section.id} title={section.title} items={cards(section.items)} />)}
      {config.status === 'ready' && <HomepageStars initialIds={config.data.stars} people={homepage?.stars.map(person => ({
        id: person.id, name: person.homepageDisplayName || [person.firstName, person.lastName].join(' ').trim(),
        image: person.imageKey ? homepageArtwork('person', person.id) : undefined,
      })) ?? []} />}
    </div>
  </div>;
}
