'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { authApi, fieldStyle, submitStyle } from './auth-controls';
import { AuthFeedback } from './auth-input';
import { OtpInput, otpDigits, useResendCountdown } from './otp-input';
import { ResetForm } from './reset-form';

const unavailable = 'کد امنیتی در حال حاضر در دسترس نیست. لطفاً بعداً دوباره تلاش کنید.';
const requestFailed = 'درخواست انجام نشد. دوباره تلاش کنید.';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

type Challenge = { id: string; png: string; delivery: 'email' | 'outbox' };

function request(action: string, data: object, signal = AbortSignal.timeout(10000)) {
  return fetch(authApi + '/password-recovery/' + action, {
    method: 'POST', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
}

export function RecoveryForm() {
  const pending = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [challenge, setChallenge] = useState<Challenge>();
  const [challengeVersion, setChallengeVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [captchaError, setCaptchaError] = useState('');
  const [codeError, setCodeError] = useState('');
  const [recoveryId, setRecoveryId] = useState('');
  const [verified, setVerified] = useState(false);
  const [codeVersion, setCodeVersion] = useState(0);
  const countdown = useResendCountdown();

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await request('challenge', {}, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
        if (!response.ok) return;
        const data = await response.json();
        if (!controller.signal.aborted && typeof data?.id === 'string' && typeof data?.png === 'string'
            && (data.delivery === 'email' || data.delivery === 'outbox')
            && /^[A-Za-z0-9_-]{1,256}$/.test(data.id) && data.png.length <= 200_000
            && /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data.png)) setChallenge(data);
      } catch {
        // The unavailable state covers both provider and network errors.
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [challengeVersion]);

  useEffect(() => {
    if (recoveryId && !verified && !dialog.current?.open) dialog.current?.showModal();
  }, [recoveryId, verified]);

  function refreshChallenge() {
    setChallenge(undefined);
    setLoading(true);
    setChallengeVersion(version => version + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge || pending.current || recoveryId) return;
    const data = new FormData(event.currentTarget);
    const identifier = String(data.get('identifier') ?? '').trim();
    const answer = otpDigits(String(data.get('securityCode') ?? ''));
    if (answer.length !== 4) { setCaptchaError('کد امنیتی چهاررقمی را وارد کنید.'); return; }
    pending.current = true;
    setBusy(true);
    setError('');
    setCaptchaError('');
    try {
      const response = await request('code', {
        identifierType: identifier.includes('@') ? 'email' : 'username', identifier, challengeId: challenge.id, answer,
      });
      const result = await response.json().catch(() => null);
      if (response.status === 202 && typeof result?.recoveryId === 'string' && uuid.test(result.recoveryId)) {
        setRecoveryId(result.recoveryId);
        countdown.start(60);
      } else {
        if (result?.error === 'Invalid security code.') setCaptchaError('کد وارد شده اشتباه است.');
        else setError(response.status === 400 ? 'نام کاربری یا ایمیل وارد شده را بررسی کنید.' : requestFailed);
        refreshChallenge();
      }
    } catch { setError(requestFailed); refreshChallenge(); }
    finally { pending.current = false; setBusy(false); }
  }

  async function codeAction(action: 'verify' | 'resend', code?: FormDataEntryValue | null) {
    if (!recoveryId || pending.current || (action === 'resend' && countdown.seconds > 0)) return;
    pending.current = true;
    setBusy(true);
    setCodeError('');
    try {
      const response = await request(action, { recoveryId, ...(action === 'verify' && { code }) });
      if (action === 'resend' && response.status === 202) {
        countdown.start(60);
        setCodeVersion(version => version + 1);
        return;
      }
      if (action === 'verify' && response.status === 204) {
        setVerified(true);
        return;
      }
      setCodeError(action === 'verify' && response.status === 400 ? 'کد وارد شده نامعتبر یا منقضی شده است.' : requestFailed);
    } catch { setCodeError(requestFailed); }
    finally { pending.current = false; setBusy(false); }
  }

  if (verified) return <div data-recovery-verified>
    <h2 className="mb-4 text-center text-xl">رمز عبور جدید</h2>
    <ResetForm recoveryCookie />
  </div>;

  return <div data-recovery-content>
    <p className="text-center leading-relaxed">{challenge?.delivery === 'outbox'
      ? 'حالت توسعه: کد بازیابی حساب واجد شرایط در صندوق محلی ذخیره می‌شود.'
      : 'نام کاربری یا ایمیل ثبت‌شده را وارد کنید تا کد بازیابی را درخواست کنید.'}</p>
    <form onSubmit={submit} data-recovery-form="request">
      <label className="block">
        <span className="sr-only">نام کاربری یا ایمیل</span>
        <input name="identifier" placeholder="نام کاربری / ایمیل" required maxLength={254} autoComplete="username" className={fieldStyle} />
      </label>
      {challenge ? <div data-recovery-captcha>
        <div data-auth-field>
          <label>
            <span className="sr-only">کد امنیتی</span>
            <input key={challenge.id} name="securityCode" placeholder="کد امنیتی" required inputMode="numeric"
              autoComplete="off" maxLength={4} aria-invalid={Boolean(captchaError) || undefined}
              aria-describedby={captchaError ? 'recovery-captcha-error' : undefined}
              onChange={() => setCaptchaError('')} className={fieldStyle} />
          </label>
          {captchaError && <AuthFeedback id="recovery-captcha-error">{captchaError}</AuthFeedback>}
        </div>
        <button type="button" onClick={refreshChallenge} disabled={busy} className="overflow-hidden rounded-xl focus-visible:outline-2"
          aria-label="دریافت تصویر کد امنیتی جدید">
          <Image unoptimized src={'data:image/png;base64,' + challenge.png} width={240} height={52}
            alt="تصویر کد امنیتی" className="h-13 w-full object-contain" />
        </button>
      </div> : <div>
        <p role="status" className="text-sm leading-relaxed text-white/75">{loading ? 'در حال دریافت کد امنیتی…' : unavailable}</p>
        {!loading && <button type="button" onClick={refreshChallenge} className="mt-2 text-sm text-[#d3b5ff] underline">تلاش دوباره</button>}
        {captchaError && <AuthFeedback>{captchaError}</AuthFeedback>}
      </div>}
      {error && <AuthFeedback>{error}</AuthFeedback>}
      <button type="submit" data-plain className={submitStyle + ' disabled:cursor-not-allowed'} disabled={!challenge || busy || Boolean(recoveryId)}>
        {busy ? 'در حال ارسال…' : challenge?.delivery === 'outbox' ? 'درخواست کد بازیابی' : 'ارسال ایمیل بازیابی'}
      </button>
    </form>
    <Link href="/login" className="block text-center text-sm text-white/75 hover:underline">بازگشت به ورود</Link>
    {recoveryId && <dialog ref={dialog} aria-labelledby="recovery-code-title" onCancel={event => { if (busy) event.preventDefault(); }}
      onClose={() => { setRecoveryId(''); setCodeError(''); refreshChallenge(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,28rem)] overflow-y-auto rounded-3xl border border-[#634d87] bg-[#1c1a28] p-5 text-white shadow-xl backdrop:bg-black/75 sm:p-8">
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 id="recovery-code-title" className="text-lg font-bold">تأیید کد بازیابی</h2>
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()} aria-label="بستن" className="rounded p-2 text-xl focus-visible:outline-2">×</button>
      </div>
      <p className="mb-4 text-sm text-white/80">{challenge?.delivery === 'outbox'
        ? 'در حالت توسعه، کد حساب واجد شرایط در صندوق محلی قرار می‌گیرد و ایمیلی ارسال نمی‌شود.'
        : 'درخواست بازیابی دریافت شد. ایمیل تأییدشده و پوشهٔ هرزنامه را بررسی کنید.'}</p>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void codeAction('verify', new FormData(event.currentTarget).get('code')); }}>
        <OtpInput key={codeVersion} />
        {codeError && <AuthFeedback>{codeError}</AuthFeedback>}
        <button type="submit" disabled={busy} className={submitStyle}>{busy ? 'در حال بررسی…' : 'تأیید کد'}</button>
        <button type="button" disabled={busy || countdown.seconds > 0} onClick={() => void codeAction('resend')} className="text-sm text-[#d3b5ff] underline">
          {countdown.seconds > 0 ? `ارسال دوباره پس از ${countdown.seconds} ثانیه` : 'ارسال دوبارهٔ کد'}
        </button>
      </form>
    </dialog>}
  </div>;
}
