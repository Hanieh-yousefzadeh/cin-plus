import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Brand } from '../../../components/brand';
import { LoginFields } from '../../../components/login-fields';
import { adminSessionCookie, sessionStatus } from '../../../lib/server/api';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (token && await sessionStatus(token) === 'active') redirect('/');
  const { error } = await searchParams;
  return <main className="login-layout admin-login">
    <section className="admin-login-card" aria-labelledby="login-title">
      <Brand />
      <h1 id="login-title">پنل ادمین سین‌پلاس</h1>
      <p className="admin-login-subtitle">ورود به پنل ادمین</p>
      {error === 'invalid' && <p role="alert" className="error">نام کاربری یا گذرواژه را بررسی کنید.</p>}
      {error === 'unavailable' && <p role="alert" className="error">سرویس ورود در دسترس نیست. دوباره تلاش کنید.</p>}
      <form action="/api/admin/session/login" method="post">
        <LoginFields />
        <button className="admin-login-submit" type="submit">ورود به پنل ادمین</button>
      </form>
    </section>
  </main>;
}
