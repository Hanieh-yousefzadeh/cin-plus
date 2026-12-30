import type { Metadata } from 'next';
import { contactSocialLinks } from '../../../../../shared/contact-social-links';
import { AboutPage, type AboutData } from '../../../features/about/about-page';
import { apiUrl } from '../../../features/homepage/api';

export const metadata: Metadata = { title: 'درباره ما | CIN+' };

async function loadAbout(): Promise<AboutData> {
  const response = await fetch(apiUrl('/pages/about'), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('About page unavailable.');
  return response.json();
}

async function loadLinks() {
  const response = await fetch(apiUrl('/pages/contact'), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) return [];
  const data: { socialLinks?: { url: string; label: string }[] } = await response.json();
  return contactSocialLinks(data.socialLinks).filter(link => link.icon !== 'link');
}

export default async function Page() {
  const [data, links] = await Promise.all([loadAbout().catch(() => undefined), loadLinks().catch(() => [])]);
  return <div className="min-h-dvh bg-linear-to-b pt-18 from-[#141317] from-65% to-[#201833]">
    <AboutPage data={data} />
    {links.length > 0 && <ul aria-label="شبکه‌های اجتماعی" className="mx-auto flex flex-wrap justify-center gap-4 px-4 pb-8" dir="rtl">
      {links.map(({ label, href, icon }, index) => <li key={href + index}><a href={href}
        aria-label={(icon === 'telegram' ? 'تلگرام ' : 'اینستاگرام ') + label}
        className="inline-block rounded-xl border border-white/15 bg-white/5 px-4 py-2 hover:bg-white/10"><bdi>{label}</bdi></a></li>)}
    </ul>}
  </div>;
}
