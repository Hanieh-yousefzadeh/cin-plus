import { AuthShell } from '../../../features/auth/auth-shell';
import { LoginForm } from '../../../features/auth/login-form';
import { AboutFeatures, type Feature } from '../../../features/about/about-features';
import { apiUrl } from '../../../features/homepage/api';
import { AuthPosters } from '../../../features/auth/auth-posters';

export const metadata = { title: 'ورود | CIN+' };

export default async function LoginPage() {
  const features = await (
    fetch(apiUrl('/pages/about'), { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      .then(async response => response.ok ? response.json() as Promise<{ content?: { features?: { items?: Feature[] } } }> : null)
      .then(data => data?.content?.features?.items ?? []).catch(() => [] as Feature[])
  );
  return <AuthShell mode="login" features={<>
    <AuthPosters />
    {features.length > 0 && <AboutFeatures items={features} />}
  </>}><LoginForm /></AuthShell>;
}
