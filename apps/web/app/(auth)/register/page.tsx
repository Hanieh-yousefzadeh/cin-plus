import { AuthShell } from '../../../features/auth/auth-shell';
import { RegistrationForm } from '../../../features/auth/registration-form';
import { AboutFeatures, type Feature } from '../../../features/about/about-features';
import { apiUrl } from '../../../features/homepage/api';
import { AuthPosters } from '../../../features/auth/auth-posters';

export const metadata = { title: 'ثبت‌نام | CIN+' };

async function loadFeatures(): Promise<Feature[]> {
  const response = await fetch(apiUrl('/pages/about'), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) return [];
  const data = await response.json() as { content?: { features?: { items?: Feature[] } } };
  return data.content?.features?.items?.filter(item => item.title || item.description) ?? [];
}

export default async function RegistrationPage() {
  const items = await loadFeatures().catch(() => []);
  return <AuthShell mode="register" features={<><AuthPosters />{items.length > 0 && <AboutFeatures items={items} />}</>}>
    <RegistrationForm />
  </AuthShell>;
}
