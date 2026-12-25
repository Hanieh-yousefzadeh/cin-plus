import type { Metadata } from 'next';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';
import { ContactPage, type ContactData } from '../../features/contact/contact-page';
import { apiUrl } from '../../features/homepage/api';

export const metadata: Metadata = { title: 'تماس با ما | CIN+' };

async function loadContact(): Promise<ContactData> {
  const response = await fetch(apiUrl('/pages/contact'), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Contact page unavailable.');
  return response.json();
}

export default async function Page() {
  const data = await loadContact().catch(() => undefined);
  return <div className="min-h-dvh bg-linear-to-b from-[#141317] from-65% to-[#201833] pt-18">
    <HomeHeader />
    <ContactPage data={data} />
    <HomeFooter />
  </div>;
}
