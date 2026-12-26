'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { authApi, fieldStyle, submitStyle } from './login-form';

function PasswordField({ name, label }: { name: string; label: string }) {
  const [visible, setVisible] = useState(false);
  return <div className="relative">
    <label className="sr-only" htmlFor={name}>{label}</label>
    <input id={name} name={name} type={visible ? 'text' : 'password'} placeholder={label}
      required maxLength={1024} autoComplete="new-password" className={fieldStyle + ' min-h-14 pe-24'} />
    <button type="button" aria-controls={name} aria-label={visible ? 'پنهان کردن ' + label : 'نمایش ' + label}
      onClick={() => setVisible(!visible)} className="absolute inset-y-0 inset-e-3 px-2 text-sm text-white/80 hover:underline">
      {visible ? 'پنهان کردن' : 'نمایش'}
    </button>
  </div>;
}

export function ResetForm({ token }: { token?: string }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || pending.current || done) return;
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
        body: JSON.stringify({ token, password, passwordConfirmation }),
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

  return <div className="mx-auto max-w-148.75 space-y-3 py-1 sm:space-y-6 sm:py-3">
    {!token ? <p role="alert" className="text-center text-red-200">پیوند بازیابی معتبر نیست.</p>
      : done ? <p role="status" className="text-center">رمز عبور تغییر کرد. با رمز جدید وارد شوید.</p>
      : <form onSubmit={submit} className="space-y-5">
        <p className="text-center text-white/80">یک رمز عبور قوی انتخاب کنید تا از حساب کاربری‌تان محافظت شود.</p>
        <PasswordField name="password" label="رمز عبور" />
        <PasswordField name="passwordConfirmation" label="تکرار رمز عبور" />
        {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
        <button type="submit" className={submitStyle} disabled={busy}>{busy ? 'در حال ذخیره…' : 'ذخیره رمز عبور'}</button>
      </form>}
    <Link href={done ? '/login' : '/forgot-password'} className="block text-center text-sm text-white/75 hover:underline">
      {done ? 'ورود به پنل کاربری' : 'درخواست پیوند بازیابی'}
    </Link>
  </div>;
}
