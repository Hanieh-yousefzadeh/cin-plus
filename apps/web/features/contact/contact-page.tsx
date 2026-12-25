import Image from 'next/image';
import { HomeIcon } from '../../components/home-icon';

export type ContactData = {
  key: 'contact';
  body: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  socialLinks: { label: string; url: string }[];
  assets?: ('banner' | 'mascot')[];
};

function ContactCard({ href, label, icon }: { href: string; label: string; icon: 'telegram' | 'instagram' | 'email' | 'phone' | 'link' }) {
  return <li className="min-w-0">
    <a href={href} className="flex min-h-25 cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border border-white/15 bg-linear-to-br from-white/10 via-black/10 to-[#302839]/35 p-3 text-center text-xs hover:border-white/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8E3FF5]">
      <span aria-hidden="true" className="flex size-7 items-center justify-center text-[#8E3FF5]">
        {icon === 'telegram' || icon === 'instagram' ? <HomeIcon name={icon} /> : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-6">
            {icon === 'email' ? <><rect x="2" y="4" width="20" height="16" rx="3" /><path d="m3 6 9 7 9-7" /></>
              : icon === 'phone' ? <path d="M7 3H4a1 1 0 0 0-1 1 17 17 0 0 0 17 17 1 1 0 0 0 1-1v-3l-5-2-2 2a13 13 0 0 1-7-7l2-2-2-5Z" />
                : <path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 10a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-2 2" />}
          </svg>
        )}
      </span>
      <bdi className="max-w-full wrap-anywhere">{label}</bdi>
    </a>
  </li>;
}

export function ContactPage({ data }: { data?: ContactData }) {
  const socialLinks = (data?.socialLinks ?? []).flatMap(({ label, url }) => {
    const target = URL.parse(url);
    if (!target || !['https:', 'http:'].includes(target.protocol) || target.username || target.password) return [];
    const host = target.hostname.toLowerCase();
    const icon = host === 't.me' || host === 'telegram.me' ? 'telegram'
      : host === 'instagram.com' || host === 'www.instagram.com' ? 'instagram' : 'link';
    const username = target.pathname.split('/').filter(Boolean)[0];

    return [{
      label: `@${username}`,
      href: target.href,
      icon
    } as const];
  });
  const hasCards = socialLinks.length > 0 || data?.email || data?.phone;
  const hasMascot = data?.assets?.includes('mascot');
  return <main dir="rtl" lang="fa" className="mx-auto max-w-233 space-y-12 px-4 pt-12 pb-18 sm:px-6 md:space-y-20 md:pt-4">
    {data?.assets?.includes('banner') && <Image src="/api/contact/assets/banner" alt="" width={884} height={272}
      unoptimized className="h-auto w-full rounded-2xl" />}
    <section aria-labelledby="contact-title" className={`grid items-center gap-8 ${hasMascot ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,231px)]' : ''}`}>
      <div className="min-w-0">
        <h1 id="contact-title" className="text-2xl font-bold sm:text-[35px]">
          <span className="bg-linear-to-l from-[#8E3FF5] to-[#F0E6FD] bg-clip-text text-transparent">تماس با ما</span>
        </h1>
        <span aria-hidden="true" className="mt-4 mb-6 block h-px w-6 bg-[#8A38F5]" />
        {!data ? <p role="alert">دریافت اطلاعات تماس ممکن نشد.</p> : <>
          {data.body && <p className="whitespace-pre-line text-base leading-7">{data.body}</p>}
          {hasCards && <ul className="mt-6 grid max-w-125 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
            {socialLinks.map((link, index) => <ContactCard key={link.href + index} {...link} />)}
            {data.email && <ContactCard href={'mailto:' + encodeURIComponent(data.email).replace('%40', '@')} label={data.email} icon="email" />}
            {data.phone && <ContactCard href={'tel:' + encodeURIComponent(data.phone.replace(/[ ().-]/g, '')).replace('%2B', '+')} label={data.phone} icon="phone" />}
          </ul>}
          {data.address && <address className="mt-4 whitespace-pre-line not-italic">{data.address}</address>}
          {!data.body && !hasCards && !data.address && <p role="status">هنوز اطلاعات تماس ثبت نشده است.</p>}
        </>}
      </div>
      {hasMascot && <Image src="/api/contact/assets/mascot" alt="" width={231} height={236} unoptimized className="mx-auto h-auto max-w-full" />}
    </section>
  </main>;
}
