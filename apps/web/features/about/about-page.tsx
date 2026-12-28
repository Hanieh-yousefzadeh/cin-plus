import Image from 'next/image';
import { AboutFeatures, type Feature } from './about-features';

export type AboutSlot = 'banner' | 'introduction' | 'features';
export type AboutContent = {
  order: AboutSlot[];
  introduction: { heading: string; body: string };
  features: { heading: string; items: Feature[] };
};
export type AboutData = { body: string; content?: AboutContent; assets?: AboutSlot[] };

const artwork = {
  banner: { width: 884, height: 272 },
  introduction: { width: 355, height: 200 },
  features: { width: 189, height: 200 },
} as const;
function AboutArtwork({ slot }: { slot: AboutSlot }) {
  return <Image src={'/api/about/assets/' + slot} alt="" {...artwork[slot]} unoptimized
    className={slot === 'banner' ? 'h-auto w-full rounded-2xl' : 'mx-auto h-auto max-w-full'} />;
}

function AboutHeading({ children, primary = false }: { children: string; primary?: boolean }) {
  const Tag = primary ? 'h1' : 'h2';
  return <Tag className={(primary ? 'text-2xl sm:text-[35px]' : 'text-xl sm:text-2xl') + ' font-bold'}>
    <span className="bg-linear-to-l from-[#8E3FF5] to-[#F0E6FD] bg-clip-text text-transparent">{children}</span>
    <span aria-hidden="true" className="mt-4 block h-[1PX] w-6 bg-[#8A38F5]" />
  </Tag>;
}

export function AboutPage({ data }: { data?: AboutData }) {
  const content = data?.content;
  const assets = new Set(data?.assets);
  const order = content?.order ?? ['banner', 'introduction', 'features'];
  const description = content?.introduction.body ?? data?.body;
  const hasContent = assets.size > 0 || Boolean(description || content?.introduction.heading
    || content?.features.heading || content?.features.items.some(item => item.title || item.description));
  return <main dir="rtl" lang="fa" className="mx-auto max-w-233 space-y-12 px-4 pb-20 md:space-y-16 sm:px-6 lg:pb-24">
    {!data ? <p role="alert">دریافت اطلاعات صفحه ممکن نشد.</p> : !hasContent ? <p role="status">هنوز محتوایی برای نمایش ثبت نشده است.</p> :
      order.map(slot => {
        if (slot === 'banner') return assets.has(slot) ? <AboutArtwork key={slot} slot={slot} /> : null;
        if (slot === 'introduction') {
          if (!description && !content?.introduction.heading && !assets.has(slot)) return null;
          return <section key={slot} className={'grid items-center gap-8 ' + (assets.has(slot) ? 'sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : '')}>
            <div className="space-y-4">
              {content?.introduction.heading && <AboutHeading primary>{content.introduction.heading}</AboutHeading>}
              {description && <p className="whitespace-pre-line text-base leading-7 lg:w-126">{description}</p>}
            </div>
            {assets.has(slot) && <AboutArtwork slot={slot} />}
          </section>;
        }
        const items = content?.features.items.filter(item => item.title || item.description) ?? [];
        if (!items.length && !content?.features.heading && !assets.has(slot)) return null;
        return <section key={slot} className={'grid items-center gap-6 ' + (assets.has(slot) ? 'sm:grid-cols-[minmax(0,189px)_minmax(0,1fr)] sm:gap-5' : '')}>
          {assets.has(slot) && <AboutArtwork slot={slot} />}
          <div className="min-w-0 space-y-5">
            {content?.features.heading && <AboutHeading>{content.features.heading}</AboutHeading>}
            {items.length > 0 && <AboutFeatures items={items} />}
          </div>
        </section>;
      })}
  </main>;
}
