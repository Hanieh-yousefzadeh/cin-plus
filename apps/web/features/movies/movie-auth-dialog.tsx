import { useState, type FormEvent } from 'react';

const prompts = {
  comment: 'برای ثبت نظر خود باید ثبت نام کنید یا وارد شوید.',
  like: 'برای پسندیدن فیلم باید ثبت نام کنید یا وارد شوید.',
  dislike: 'برای ثبت نپسندیدن فیلم باید ثبت نام کنید یا وارد شوید.',
  favorite: 'برای افزودن فیلم به علاقه‌مندی‌ها باید ثبت نام کنید یا وارد شوید.',
  download: 'برای دانلود باید ثبت نام کنید یا وارد شوید.',
} as const;

export type AuthReason = keyof typeof prompts;

const button = 'min-h-10 rounded-lg px-5 py-2 text-base font-medium focus-visible:outline-[#a879ee]';
const primary = button + ' bg-linear-to-l px-15 from-[#62408e] to-[#611cb2]';
const field = 'mt-1 w-full rounded-lg border border-white/15 bg-[#292929] px-3 py-2 outline-[#a879ee]';

export function MovieAuthPrompt({ reason, login, error, busy }: {
  reason: AuthReason; login: (event: FormEvent<HTMLFormElement>) => void; error: string; busy: boolean;
}) {
  const [showLogin, setShowLogin] = useState(false);
  return <div className="space-y-7">
    <p className="text-center text-base leading-loose">{prompts[reason]}</p>
    {!showLogin ? <div className="grid gap-3 mb-3 sm:flex sm:flex-wrap sm:justify-center sm:gap-5">
      <button type="button" onClick={() => setShowLogin(true)} className={button + ' cursor-pointer border border-[#43296a] bg-[#1d172b] text-[#c5a6fa] px-9'}>ورود به حساب</button>
      <button type="button" disabled className={primary} title="عضویت در دسترس نیست">عضویت</button>
    </div> : <form onSubmit={login} className="mx-auto grid max-w-sm gap-3">
      {error && <p role="alert">{error}</p>}
      <label>نام کاربری<input className={field} name="username" required autoComplete="username" dir="ltr" /></label>
      <label>ایمیل<input className={field} name="email" type="email" required autoComplete="email" dir="ltr" /></label>
      <label>رمز عبور<input className={field} name="password" type="password" required autoComplete="current-password" dir="ltr" /></label>
      <button type="submit" className={primary + ' enabled:cursor-pointer disabled:opacity-50'} disabled={busy}>ورود</button>
    </form>}
  </div>;
}
