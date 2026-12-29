import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AdminShell } from '../../components/admin-shell';
import { adminSessionCookie, sessionStatus } from '../../lib/server/api';

export default async function PanelLayout({ children }: { children: ReactNode }) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const status = await sessionStatus(token);
  if (status === 'expired') redirect('/login');
  if (status === 'unavailable') return <main className="login-layout">
    <section className="surface login-card">
      <h1>پنل مدیریت در دسترس نیست</h1>
      <p>ارتباط با سرویس مدیریت برقرار نشد.</p>
      <form action="/" method="get"><button className="primary">تلاش دوباره</button></form>
    </section>
  </main>;
  return <AdminShell>{children}</AdminShell>;
}
