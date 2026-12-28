'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { authApi, submitStyle } from './auth-controls';
import { OtpInput, useResendCountdown } from './otp-input';
import { AuthFeedback, AuthInput } from './auth-input';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fields = [
  { name: 'username', title: 'نام کاربری', type: 'text', autoComplete: 'username' },
  { name: 'mobile', title: 'شماره موبایل', type: 'tel', autoComplete: 'tel' },
  { name: 'email', title: 'ایمیل', type: 'email', autoComplete: 'email' },
  { name: 'password', title: 'رمز عبور', type: 'password', autoComplete: 'new-password' },
  { name: 'passwordConfirmation', title: 'تکرار رمز عبور', type: 'password', autoComplete: 'new-password' },
] as const;

export function registrationError(status: number, retryAfter: number, verify: boolean) {
  if (status === 503) return 'سرویس پیامک در دسترس نیست. بعداً دوباره تلاش کنید.';
  if (status === 429) return retryAfter > 0 ? `پس از ${retryAfter} ثانیه دوباره تلاش کنید.` : 'کمی صبر کنید و دوباره تلاش کنید.';
  if (verify && status === 400) return 'کد تأیید نامعتبر یا منقضی شده است.';
  if (status === 409) return 'ثبت‌نام با این اطلاعات تکمیل نشد.';
  return status === 400 ? 'اطلاعات واردشده را بررسی کنید.' : 'درخواست انجام نشد. دوباره تلاش کنید.';
}

export function RegistrationForm() {
  const router = useRouter();
  const running = useRef(false);
  const [registrationId, setRegistrationId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmationError, setConfirmationError] = useState('');
  const [matched, setMatched] = useState(false);
  const [notice, setNotice] = useState('');
  const [codeVersion, setCodeVersion] = useState(0);
  const countdown = useResendCountdown();

  async function send(operation: 'start' | 'verify' | 'resend', payload?: object) {
    if (running.current || (operation === 'resend' && countdown.seconds > 0)) return;
    running.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    let navigating = false;
    try {
      const suffix = operation === 'start' ? '' : '/' + registrationId + '/' + operation;
      const response = await fetch(authApi + '/registration' + suffix, {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
        ...(payload && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
      });
      const data = await response.json().catch(() => null);
      if (operation === 'verify' && response.status === 201 && data?.status === 'registered') {
        router.replace('/login');
        navigating = true;
      } else {
        if (operation !== 'verify' && (response.status === 202 || response.status === 503) &&
          typeof data?.registrationId === 'string' && uuid.test(data.registrationId)) {
          setRegistrationId(data.registrationId);
        }
        const retryAfter = Number(response.headers.get('Retry-After'));
        if (response.status === 202) {
          setNotice('درخواست ارسال کد تأیید پذیرفته شد.');
          countdown.start(60);
          setCodeVersion(version => version + 1);
        } else {
          if (operation === 'resend' && response.status === 429 && Number.isSafeInteger(retryAfter) && retryAfter > 0) {
            countdown.start(retryAfter);
          }
          setError(registrationError(response.status, retryAfter, operation === 'verify'));
        }
      }
    } catch { setError('درخواست انجام نشد. دوباره تلاش کنید.'); }
    finally { if (!navigating) { running.current = false; setBusy(false); } }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (registrationId) void send('verify', { code: data.get('code') });
    else if (data.get('password') !== data.get('passwordConfirmation')) setConfirmationError('تکرار رمز عبور مطابقت ندارد.');
    else void send('start', Object.fromEntries(data));
  }

  return <form key={registrationId ? 'verify' : 'register'} onSubmit={submit} className="space-y-3">
    {registrationId
      ? <OtpInput key={codeVersion} />
      : fields.map(field => <AuthInput key={field.name} label={field.title}
        icon={field.name === 'username' ? 'user' : field.name === 'mobile' ? 'phone' : field.name === 'email' ? 'email' : 'password'}
        error={field.name === 'passwordConfirmation' ? confirmationError : undefined}
        success={field.name === 'passwordConfirmation' && matched ? 'رمزهای عبور مطابقت دارند.' : undefined}
        onChange={event => {
          if (field.type !== 'password' || !event.currentTarget.form) return;
          const values = new FormData(event.currentTarget.form);
          setMatched(Boolean(values.get('password')) && values.get('password') === values.get('passwordConfirmation'));
          setConfirmationError('');
        }}
        name={field.name} type={field.type} autoComplete={field.autoComplete} required />)}
    {error && <AuthFeedback>{error}</AuthFeedback>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    <button type="submit" disabled={busy} className={submitStyle}>{busy ? 'در حال بررسی…' : registrationId ? 'تأیید کد' : 'ثبت‌نام'}</button>
    {registrationId && <button type="button" disabled={busy || countdown.seconds > 0} onClick={() => void send('resend')}
      className="cursor-pointer rounded px-2 py-1 text-sm text-[#d3b5ff] underline focus-visible:outline-2 disabled:cursor-wait">
      {countdown.seconds > 0 ? `ارسال دوباره پس از ${countdown.seconds} ثانیه` : 'ارسال دوبارهٔ کد'}
    </button>}
  </form>;
}
