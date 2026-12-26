'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { HomeHeader } from '../../../components/home-header';
import { HomeFooter } from '../../../components/home-footer';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const messages: Record<string, string> = {
  loading: 'در حال بررسی پرداخت…',
  unverified: 'پرداخت هنوز تأیید نشده است.',
  delivered: 'پرداخت تأیید شد و اشتراک در حساب شما ثبت شد.',
  failed: 'پرداخت ناموفق بود.',
  cancelled: 'پرداخت لغو شد.',
  expired: 'مهلت پرداخت پایان یافته است.',
  waiting_for_unblock: 'پرداخت تأیید شد. ثبت اشتراک در انتظار رفع محدودیت حساب است.',
  support_review: 'پرداخت برای بررسی به پشتیبانی ارجاع شد.',
  invalid: 'شناسه‌های پیگیری پرداخت معتبر نیستند.',
  guest: 'برای بررسی پرداخت، دوباره وارد حساب شوید.',
  error: 'بررسی پرداخت انجام نشد. دوباره تلاش کنید.',
};

export default function PaymentReturnPage() {
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function verify() {
      try {
        const query = new URLSearchParams(location.search);
        const saved = new URLSearchParams(sessionStorage.getItem('cin-subscription-return') ?? '');
        const source = query.has('orderId') || query.has('attemptId') ? query : saved;
        const orderId = source.get('orderId') ?? '';
        const attemptId = source.get('attemptId') ?? '';
        if (!uuid.test(orderId) || !uuid.test(attemptId) || source.getAll('orderId').length !== 1 || source.getAll('attemptId').length !== 1) {
          if (!controller.signal.aborted) setStatus('invalid');
          return;
        }
        const response = await fetch('/api/viewer/movie-details/me/subscription-orders/' +
          orderId + '/payment-attempts/' + attemptId + '/verify', {
          method: 'POST', signal: controller.signal, cache: 'no-store',
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) { setStatus('guest'); return; }
        if (!response.ok) throw new Error('Verification failed');
        const data = await response.json();
        if (controller.signal.aborted) return;
        const next = data.attemptId === attemptId && typeof data.status === 'string' &&
          ['unverified', 'delivered', 'failed', 'cancelled', 'expired', 'waiting_for_unblock', 'support_review'].includes(data.status)
          ? data.status : 'error';
        setStatus(next);
      } catch {
        if (!controller.signal.aborted) setStatus('error');
      }
    }
    void verify();
    return () => controller.abort();
  }, [attempt]);

  return <div className="flex min-h-dvh flex-col">
    <HomeHeader />
    <main dir="rtl" lang="fa" className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-8">
      <section className="space-y-5 rounded-3xl border border-white/10 bg-[#1c1c1e] p-6 sm:p-8">
        <h1 className="text-xl font-bold">نتیجه پرداخت اشتراک</h1>
        <p role={status === 'error' ? 'alert' : 'status'}>{messages[status]}</p>
        <div className="flex flex-wrap gap-4">
          {['error', 'unverified', 'guest'].includes(status) && <button type="button"
            className="cursor-pointer rounded-xl bg-[#51367a] px-4 py-2 focus-visible:outline-2 focus-visible:outline-[#bca3f5]"
            onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>بررسی دوباره</button>}
          <Link href="/profile" className="cursor-pointer rounded-xl border border-white/20 px-4 py-2 focus-visible:outline-2">بازگشت به پروفایل</Link>
        </div>
      </section>
    </main>
    <div className="w-full"><HomeFooter /></div>
  </div>;
}
