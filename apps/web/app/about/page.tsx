import type { Metadata } from 'next';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';
import { AboutPage, type AboutData } from '../../features/about/about-page';
import { apiUrl } from '../../features/homepage/api';

export const metadata: Metadata = { title: 'درباره ما | CIN+' };

async function loadAbout(): Promise<AboutData> {
  const response = await fetch(apiUrl('/pages/about'), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('About page unavailable.');
  return response.json();
}

export default async function Page() {
  const data = await loadAbout().catch(() => undefined);
  return <div className="min-h-dvh bg-linear-to-b pt-18 from-[#141317] from-65% to-[#201833]">
    <HomeHeader />
    <AboutPage data={data} />
    <HomeFooter />
  </div>;
}
