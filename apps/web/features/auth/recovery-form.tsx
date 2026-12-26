'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { authApi, fieldStyle, submitStyle } from './login-form';

export function RecoveryForm({ captchaToken, challenge }: { captchaToken?: string; challenge?: ReactNode }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!captchaToken || pending.current || accepted) return;
    const data = new FormData(event.currentTarget);
    const identifier = String(data.get('identifier') ?? '').trim();
    const identifierType = identifier.includes('@') ? 'email' : 'username';
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(authApi + '/password-recovery', {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifierType, identifier, captcha: captchaToken }),
      });
      if (response.status === 202) setAccepted(true);
      else setError(response.status === 400
        ? 'نام کاربری، ایمیل یا کد امنیتی را بررسی کنید.'
        : 'بازیابی رمز عبور در حال حاضر در دسترس نیست. دوباره تلاش کنید.');
    } catch {
      setError('ارسال درخواست انجام نشد. دوباره تلاش کنید.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div className="mx-auto max-w-148.75 space-y-3 py-1 sm:space-y-6 sm:py-3">
    {captchaToken && <p className="text-center leading-relaxed">نام کاربری یا ایمیل ثبت‌شده را وارد کنید. اگر حسابی پیدا شود، پیوند بازیابی به ایمیل شما ارسال می‌شود.</p>}
    <form onSubmit={submit} className="space-y-5">
      <label className="block">
        <span className="sr-only">نام کاربری یا ایمیل</span>
        <input name="identifier" placeholder="نام کاربری / ایمیل" required maxLength={254} autoComplete="username" className={fieldStyle + ' min-h-14'} />
      </label>
      {challenge}
      {!captchaToken && <p role="status" className="text-sm leading-relaxed text-white/75">
        سرویس بازیابی رمز عبور و ارسال پیوند در حال حاضر در دسترس نیست. لطفاً بعداً دوباره تلاش کنید.
      </p>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      {accepted && <p role="status" className="text-sm">اگر حسابی با این مشخصات وجود داشته باشد، پیوند بازیابی ارسال می‌شود.</p>}
      <button type="submit" className={submitStyle + ' disabled:cursor-not-allowed'} disabled={!captchaToken || busy || accepted}>
        {busy ? 'در حال ارسال…' : 'ارسال ایمیل بازیابی'}
      </button>
    </form>
    <Link href="/login" className="block text-center text-sm text-white/75 hover:underline">بازگشت به ورود</Link>
  </div>;
}
