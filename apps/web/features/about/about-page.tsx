import Image from 'next/image';

export type AboutSlot = 'banner' | 'introduction' | 'features';
export type Feature = { icon: 'devices' | 'speed' | 'quality'; title: string; description: string };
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
function FeatureIcon({ icon }: { icon: Feature['icon'] }) {
  return <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mx-auto size-8 text-[#7942bc]">
    {icon === 'devices' ? <>
      <path d="M5 21V9a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v6M5 21h14m-14 0-3 3v2h17" />
      <rect x="20" y="15" width="9" height="11" rx="2" /><path d="M23 23h3" />
    </> : icon === 'speed' ? (
      <path d="M16 3h10l-7 10h7L10 29l4-12H7l9-14Z" />
    ) : <>
      <path d="M13 26H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h19a3 3 0 0 1 3 3v6M12 3v7l3-2 3 2V3" />
      <circle cx="21" cy="21" r="6" /><path d="m25.3 25.3 4 4" />
    </>}
  </svg>;
}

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
            {items.length > 0 && <ul className="grid gap-6 sm:grid-flow-col sm:auto-cols-fr sm:gap-0">
              {items.map(item => <li key={item.icon} className="relative min-w-0 px-3 text-center sm:not-last:after:absolute sm:not-last:after:inset-e-0 sm:not-last:after:top-8 sm:not-last:after:h-10 sm:not-last:after:w-1 sm:not-last:after:rounded-full sm:not-last:after:bg-white/35">
                <FeatureIcon icon={item.icon} />
                {item.title && <p className="mt-4 text-sm leading-6">{item.title}</p>}
                {item.description && <p className="mt-1 text-xs leading-5 text-white/85">{item.description}</p>}
              </li>)}
            </ul>}
          </div>
        </section>;
      })}
  </main>;
}
