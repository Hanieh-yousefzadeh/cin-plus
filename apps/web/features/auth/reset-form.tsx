'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { authApi, submitStyle } from './auth-controls';
import { AuthFeedback, AuthInput } from './auth-input';

export function ResetForm({ token, recoveryCookie = false }: { token?: string; recoveryCookie?: boolean }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((!token && !recoveryCookie) || pending.current || done) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    const passwordConfirmation = data.get('passwordConfirmation');
    if (password !== passwordConfirmation) {
      setError('رمز عبور و تکرار آن یکسان نیستند.');
      return;
    }
    if (!password || new TextEncoder().encode(password).length > 1024) {
      setError('طول رمز عبور معتبر نیست.');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(authApi + '/password-recovery/reset', {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(token && { token }), password, passwordConfirmation }),
      });
      if (response.status === 204) setDone(true);
      else setError(response.status === 400
        ? 'پیوند بازیابی نامعتبر است یا منقضی شده. پیوند تازه‌ای درخواست کنید.'
        : 'تغییر رمز عبور در حال حاضر در دسترس نیست. دوباره تلاش کنید.');
    } catch {
      setError('تغییر رمز عبور انجام نشد. دوباره تلاش کنید.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div data-recovery-content>
    {!token && !recoveryCookie ? <AuthFeedback>پیوند بازیابی معتبر نیست.</AuthFeedback>
      : done ? <p role="status" className="text-center">رمز عبور تغییر کرد. با رمز جدید وارد شوید.</p>
      : <form onSubmit={submit} data-recovery-form="reset">
        <p className="text-sm text-white/80">یک رمز عبور قوی انتخاب کنید تا از حساب کاربری‌تان محافظت شود.</p>
        <AuthInput icon="password" name="password" label="رمز عبور" type="password" required maxLength={1024} autoComplete="new-password" />
        <AuthInput icon="password" name="passwordConfirmation" label="تکرار رمز عبور" type="password" required maxLength={1024} autoComplete="new-password" />
        {error && <AuthFeedback>{error}</AuthFeedback>}
        <button type="submit" data-plain className={submitStyle} disabled={busy}>{busy ? 'در حال ذخیره…' : 'ثبت'}</button>
      </form>}
    <Link href={done ? '/login' : '/forgot-password'} className="block text-center text-sm text-[#aaa5b1] hover:underline">
      {done ? 'ورود به پنل کاربری' : 'رمز عبورم را فراموش کرده‌ام'}
    </Link>
  </div>;
}
