import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Dashboard } from '../../features/dashboard/dashboard';
import { growthOptions, revenueOptions } from '../../features/dashboard/charts';
import { adminSessionCookie, loadDashboard } from '../../lib/server/api';

export default async function DashboardPage({ searchParams }: {
  searchParams: Promise<{ error?: string; range?: string; month?: string }>;
}) {
  const [cookieStore, params] = await Promise.all([cookies(), searchParams]);
  const token = cookieStore.get(adminSessionCookie)?.value;
  if (!token) redirect('/login');

  const range = growthOptions.find(option => option.value === params.range)?.value ?? '30d';
  const month = revenueOptions.find(option => option.value === params.month)?.value ?? 'current';
  const result = await loadDashboard(token, range, month);
  if (result.status === 'expired') redirect('/login');
  return <>
    {params.error === 'logout' && <p className="error" role="alert">خروج از حساب انجام نشد. دوباره تلاش کنید.</p>}
    <Dashboard snapshot={result.status === 'ready' ? result.snapshot : null} range={range} month={month} />
  </>;
}
