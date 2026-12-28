import { AuthShell } from '../../../features/auth/auth-shell';
import { ResetForm } from '../../../features/auth/reset-form';

export const metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } };

export default async function ResetPasswordPage({ searchParams }: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return <AuthShell mode="recovery" recoveryTitle="رمز عبور جدید">
    <ResetForm token={typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined} />
  </AuthShell>;
}
