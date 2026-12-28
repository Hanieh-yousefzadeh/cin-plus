'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { OtpInput, useResendCountdown } from './otp-input';
import { AuthFeedback, AuthInput } from './auth-input';
import { authApi, submitStyle } from './auth-controls';

export function LoginForm() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [otpError, setOtpError] = useState('');
  const [notice, setNotice] = useState('');
  const [mobile, setMobile] = useState('');
  const [otpOpen, setOtpOpen] = useState(false);
  const [codeVersion, setCodeVersion] = useState(0);
  const countdown = useResendCountdown();

  async function send(path: string, payload: object) {
    return fetch(authApi + path, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  }

  async function passwordLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const data = new FormData(event.currentTarget);
    running.current = true;
    setBusy(true);
    setError('');
    let navigating = false;
    try {
      const response = await send('/login', {
        username: data.get('username'), email: data.get('email'), password: data.get('password'),
      });
      if (response.ok) { navigating = true; router.replace('/profile'); }
      else setError(response.status === 400 || response.status === 401
        ? 'نام کاربری، ایمیل یا رمز عبور را بررسی کنید.' : 'ورود انجام نشد. دوباره تلاش کنید.');
    } catch { setError('ورود انجام نشد. دوباره تلاش کنید.'); }
    finally { if (!navigating) { running.current = false; setBusy(false); } }
  }

  async function requestCode(number: string) {
    if (running.current || countdown.seconds > 0) return;
    running.current = true;
    setBusy(true);
    setOtpError('');
    setNotice('');
    try {
      const response = await send('/login/otp', { mobile: number });
      if (response.status === 202) {
        setMobile(number);
        countdown.start(60);
        setCodeVersion(version => version + 1);
        setNotice('اگر شماره تأیید شده باشد و محدودیت ارسال برقرار نباشد، کد ارسال می‌شود.');
      } else setOtpError(response.status === 400 ? 'شماره موبایل را بررسی کنید.'
        : response.status === 503 ? 'سرویس پیامک در حال حاضر در دسترس نیست.'
          : 'ارسال پیامک انجام نشد. دوباره تلاش کنید.');
    } catch { setOtpError('ارسال درخواست انجام نشد. دوباره تلاش کنید.'); }
    finally { running.current = false; setBusy(false); }
  }

  async function otpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!mobile) { await requestCode(String(data.get('mobile') ?? '').trim()); return; }
    if (running.current) return;
    const code = String(data.get('code') ?? '');
    if (!/^[0-9]{6}$/.test(code)) { setOtpError('کد شش‌رقمی را کامل وارد کنید.'); return; }
    running.current = true;
    setBusy(true);
    setOtpError('');
    let navigating = false;
    try {
      const response = await send('/login/otp/verify', { mobile, code });
      if (response.ok) {
        navigating = true;
        dialog.current?.close();
        router.replace('/profile');
      } else setOtpError(response.status === 400 || response.status === 401
        ? 'کد تأیید نامعتبر یا منقضی شده است.' : 'ورود انجام نشد. دوباره تلاش کنید.');
    } catch { setOtpError('ورود انجام نشد. دوباره تلاش کنید.'); }
    finally { if (!navigating) { running.current = false; setBusy(false); } }
  }

  return <>
    <form onSubmit={passwordLogin} className="space-y-3">
      <AuthInput label="نام کاربری" icon="user" name="username" required maxLength={254} autoComplete="username" />
      <AuthInput label="ایمیل" icon="email" name="email" type="email" required maxLength={254} autoComplete="email" />
      <AuthInput label="رمز عبور" icon="password" name="password" type="password" required autoComplete="current-password" />
      {error && <AuthFeedback>{error}</AuthFeedback>}
      <label className="flex items-center gap-2 text-sm text-white/80">
        <span className="relative grid size-4 shrink-0 place-items-center">
          <input type="checkbox" checked={otpOpen} disabled={busy} aria-controls="otp-login-dialog"
            onChange={() => { dialog.current?.showModal(); setOtpOpen(true); }}
            className="peer size-full cursor-pointer appearance-none rounded-sm border border-white/25 bg-[#3b3947] checked:bg-[#6954bc] focus-visible:outline-2 focus-visible:outline-[#bca3f5] disabled:cursor-not-allowed" />
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"
            className="pointer-events-none absolute size-3 opacity-0 peer-checked:opacity-100">
            <path d="m3 8 3 3 7-7" />
          </svg>
        </span>
        ورود با رمز یکبار مصرف
      </label>
      <button type="submit" disabled={busy} data-plain className={`${submitStyle} shadow-[inset_3px_3px_6px_#b980ff50]`}>{busy ? 'در حال بررسی…' : 'ورود به پنل کاربری'}</button>
      <Link href="/forgot-password" className="block text-center pt-3 text-sm text-[#939393] hover:text-white">رمز عبورم را فراموش کرده‌ام</Link>
    </form>
    <dialog id="otp-login-dialog" ref={dialog} aria-labelledby="otp-login-title" onClose={() => setOtpOpen(false)}
      onCancel={event => { if (busy) event.preventDefault(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,28rem)] overflow-y-auto rounded-3xl border border-[#634d87] bg-[#1c1a28] p-5 text-white shadow-xl backdrop:bg-black/75 sm:p-8">
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 id="otp-login-title" className="text-lg font-bold">ورود با رمز یکبار مصرف</h2>
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()} aria-label="بستن" className="cursor-pointer rounded p-2 text-xl focus-visible:outline-2">×</button>
      </div>
      <form onSubmit={otpSubmit} className="space-y-4">
        {mobile ? <OtpInput key={codeVersion} /> : <AuthInput label="شماره موبایل" icon="phone" name="mobile" type="tel" inputMode="tel" autoComplete="tel" required maxLength={64} />}
        {otpError && <AuthFeedback>{otpError}</AuthFeedback>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        <button type="submit" disabled={busy || (!mobile && countdown.seconds > 0)} className={submitStyle}>
          {busy ? 'در حال بررسی…' : mobile ? 'تأیید و ورود' : 'ارسال کد'}
        </button>
        {mobile && <div className="flex flex-wrap gap-3 text-sm text-[#d3b5ff]">
          <button type="button" disabled={busy || countdown.seconds > 0} onClick={() => void requestCode(mobile)} className="underline disabled:opacity-70">
            {countdown.seconds > 0 ? `ارسال دوباره پس از ${countdown.seconds} ثانیه` : 'ارسال دوبارهٔ کد'}
          </button>
          <button type="button" disabled={busy} onClick={() => { setMobile(''); countdown.start(0); setOtpError(''); setNotice(''); }} className="underline">تغییر شماره</button>
        </div>}
      </form>
    </dialog>
  </>;
}
