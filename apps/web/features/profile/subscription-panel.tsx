'use client';

import { createElement, useEffect, useRef, useState } from 'react';
import { renderSubscriptionPlanIcon, type PlanIconKey } from '../../../../shared/subscription-plan-icon';

export const threeMonthPriceToman = '350000';
const cards = [
  { term: 'one_month', title: 'اشتراک یک‌ماهه', previewPrice: '250000', badge: 'پلن محبوب',
    border: '[--plan-border-start:#ffc800] [--plan-border-end:#fc4f0b]',
    surface: 'from-[#514a40] via-[#3f2a22] to-[#282411] [--plan-glow-a:#ab651c] [--plan-glow-b:#8c6b20]' },
  { term: 'three_months', title: 'اشتراک سه‌ماهه', previewPrice: threeMonthPriceToman, badge: 'پلن ویژه',
    border: '[--plan-border-start:#c2f954] [--plan-border-end:#2d99cf]',
    surface: 'from-[#454d42] via-[#233533] to-[#202f38] [--plan-glow-a:#3b7476] [--plan-glow-b:#73813e]' },
  { term: 'one_year', title: 'اشتراک یک‌ساله', previewPrice: '450000', badge: 'Vip',
    border: '[--plan-border-start:#732dcf] [--plan-border-end:#54b8f9]',
    surface: 'from-[#4a4b50] via-[#28253c] to-[#192b33] [--plan-glow-a:#6348a9] [--plan-glow-b:#42748c]' },
] as const;
const cardInteraction = [
  '[--plan-emphasis:0]',
  'hover:[--plan-emphasis:1] has-[:focus-visible]:[--plan-emphasis:1] data-[selected=true]:[--plan-emphasis:1]',
  'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit]',
  'before:bg-[radial-gradient(ellipse_at_68%_65%,var(--plan-glow-a),transparent_58%),radial-gradient(ellipse_at_24%_38%,var(--plan-glow-b),transparent_54%)]',
  'before:bg-size-[100%_175%] before:bg-no-repeat before:bg-position-[center_52%] before:opacity-[calc(var(--plan-emphasis)*.72)]',
  'motion-safe:before:animate-[cin-plan-glow-sweep_2.4s_ease-in-out_infinite_alternate] motion-safe:before:[animation-play-state:paused]',
  'motion-safe:hover:before:[animation-play-state:running] motion-safe:has-[:focus-visible]:before:[animation-play-state:running] motion-safe:data-[selected=true]:before:[animation-play-state:running]',
  'after:pointer-events-none after:absolute after:-inset-px after:rounded-[inherit] after:p-px after:opacity-(--plan-emphasis)',
  'after:bg-[linear-gradient(90deg_in_srgb,var(--plan-border-start),var(--plan-border-end))]',
  'after:[mask-image:linear-gradient(#fff_0_0),linear-gradient(#fff_0_0)] after:[mask-clip:content-box,border-box] after:[mask-composite:exclude]',
  'motion-safe:before:transition-opacity motion-safe:after:transition-opacity',
  'motion-safe:before:duration-[480ms] motion-safe:after:duration-[480ms] motion-safe:before:ease-in-out motion-safe:after:ease-in-out',
].join(' ');
type Plan = { id: string; name: string; term: string; priceToman: string;
  discountPriceToman?: string; features?: string[]; badge?: string; icon?: PlanIconKey; iconSvg?: string };
const formatPrice = new Intl.NumberFormat('fa-IR');
const checkoutApi = '/api/viewer/movie-details/me/subscription-orders';
const paymentGatewayReady = false;
const gatewayNotice = 'درگاه پرداخت به‌زودی فعال می‌شود 💜';

export function checkoutHref(value: unknown) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.test') ||
    host.endsWith('.invalid') || host.endsWith('.example')) return null;
  return url.href;
}

async function checkoutRequest(path: string, key: string, payload?: object) {
  const response = await fetch(checkoutApi + path, { method: 'POST', cache: 'no-store',
    headers: { 'Idempotency-Key': key, ...(payload && { 'Content-Type': 'application/json' }) },
    ...(payload && { body: JSON.stringify(payload) }),
  });
  if (response.status === 401) throw new Error('برای خرید اشتراک وارد حساب شوید.');
  if (response.status === 503) throw new Error('درگاه پرداخت برای این سفارش پیکربندی نشده است.');
  if (!response.ok) throw new Error('درخواست پرداخت ثبت نشد. دوباره تلاش کنید.');
  return response.json();
}

function PurchaseAction({ onClick }: { onClick: () => void }) {
  return <div className="flex justify-center pt-4 sm:pt-8">
    <button type="button" onClick={onClick}
      className="inline-flex min-h-14 w-full max-w-77.5 cursor-pointer items-center justify-center gap-2 rounded-xl bg-linear-to-r from-[#5915ba] to-[#65448e] px-5 py-3 font-bold text-white shadow-[inset_3px_3px_3px_#bca3f544] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bca3f5] motion-safe:transition-[filter,transform] motion-safe:active:scale-[0.98]">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-6">
        <path d="M3 9c4 4 7 3 9-5 2 8 5 9 9 5l-3.5 10h-11L3 9Z" />
      </svg>
      خرید اشتراک
    </button>
  </div>;
}

export function SubscriptionPanel() {
  const [plans, setPlans] = useState<Plan[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [announcement, setAnnouncement] = useState(0);
  const running = useRef(false);
  const keys = useRef(new Map<string, { order: string; attempt: string }>());
  const validPlans = plans?.filter(plan => /^[1-9]\d*$/.test(plan.priceToman)) ?? [];
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(0), 4500);
    return () => clearTimeout(timer);
  }, [announcement]);

  async function checkout(selectedPlan: Plan | undefined) {
    if (!selectedPlan || running.current) return;
    running.current = true;
    setBusy(true);
    setNotice('');
    let redirecting = false;
    try {
      const { id, priceToman, discountPriceToman } = selectedPlan;
      const retryKeys = keys.current.get(id) ?? { order: crypto.randomUUID(), attempt: crypto.randomUUID() };
      keys.current.set(id, retryKeys);
      const order = await checkoutRequest('', retryKeys.order, { planId: id });
      if (order.planId !== id || order.priceToman !== (discountPriceToman ?? priceToman) || order.unit !== 'toman') {
        throw new Error('قیمت سفارش با قیمت طرح یکسان نیست. پرداخت آغاز نشد.');
      }
      const attempt = await checkoutRequest('/' + encodeURIComponent(order.id) + '/payment-attempts', retryKeys.attempt);
      if (attempt.orderId !== order.id) throw new Error('تلاش پرداخت به این سفارش تعلق ندارد.');
      const params = new URLSearchParams({ orderId: order.id, attemptId: attempt.id });
      const statusPage = '/profile/payment-return?' + params;
      const url = attempt.status === 'in_progress' ? checkoutHref(attempt.checkoutUrl) : null;
      if (attempt.status === 'in_progress' && attempt.checkoutUrl && !url) {
        throw new Error('نشانی درگاه پرداخت معتبر نیست.');
      }
      // The future provider must return to the status page, with these identifiers or in the same tab.
      if (url) sessionStorage.setItem('cin-subscription-return', params.toString());
      window.location.assign(url ?? statusPage);
      redirecting = true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'آغاز پرداخت انجام نشد.');
    } finally {
      if (!redirecting) { running.current = false; setBusy(false); }
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/viewer/movie-details/subscription-plans', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Plans unavailable');
        const data: Plan[] = await response.json();
        if (!controller.signal.aborted) setPlans(data);
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt]);
  return <section aria-labelledby="subscription-plans-title" className="space-y-5">
    <style href="cin-profile-plan-motion" precedence="default">{`
      @keyframes cin-plan-glow-sweep {
        from { background-position: center 100%; }
        to { background-position: center 12%; }
      }
    `}</style>
    <h1 id="subscription-plans-title" className="text-xl font-bold">اشتراک</h1>
    {!plans && !error && <p role="status">در حال دریافت طرح‌های اشتراک…</p>}
    {error && <div role="alert">دریافت طرح‌ها ممکن نشد. <button type="button" className="cursor-pointer underline"
      onClick={() => { setError(false); setAttempt(value => value + 1); }}>تلاش دوباره</button></div>}
    <div className="grid gap-5 lg:grid-cols-3 xl:gap-10">
      {cards.flatMap(card => {
        const matches = validPlans.filter(plan => plan.term === card.term);
        const entries: (Plan | undefined)[] = plans?.length === 0 ? [undefined] : matches;
        return entries.map(plan => {
        const selectionId = plan?.id ?? card.term;
        const pressed = selected === selectionId;
        const price = plan?.discountPriceToman ?? plan?.priceToman ?? card.previewPrice;
        const badge = plan ? plan.badge : card.badge;
        return <article key={selectionId} data-selected={pressed} className={`relative isolate flex min-w-0 flex-col gap-6 rounded-3xl border border-white/20 bg-linear-to-br ${card.surface} ${card.border} p-6 ${cardInteraction}`}>
          <div className="flex items-center justify-between gap-2">
            {renderSubscriptionPlanIcon(createElement, card.term, plan?.icon, plan?.iconSvg)}
            {badge && <bdi className="rounded-full border border-white/35 px-3 py-1 text-xs">{badge}</bdi>}
          </div>
          <div><h2>{plan?.name ?? card.title}</h2><p className="mt-2 font-bold">
            {plan?.discountPriceToman && <del className="me-2 opacity-70">{formatPrice.format(BigInt(plan.priceToman))}</del>}
            {formatPrice.format(BigInt(price))} تومان</p>
            {!plan && <p className="mt-2 text-sm">پیش‌نمایش · فعلاً قابل خرید نیست</p>}
          </div>
          {!!plan?.features?.length && <ul className="space-y-2 text-sm text-white/85">
            {plan.features.map((benefit, index) => <li key={index}><span aria-hidden="true">✓ </span>{benefit}</li>)}
          </ul>}
          <button type="button" aria-pressed={pressed} onClick={() => {
            setSelected(selectionId);
            if (paymentGatewayReady) void checkout(plan);
            else setAnnouncement(count => count + 1);
          }}
            className="relative isolate mt-auto cursor-pointer rounded-2xl border border-[#7754ac]/60 bg-linear-to-r from-[#4c3474] to-[#65488e] p-3 text-white before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:bg-linear-to-r before:from-[#5915ba] before:to-[#65488e] before:opacity-(--plan-emphasis) motion-safe:before:transition-opacity motion-safe:before:duration-480 motion-safe:transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bca3f5] motion-safe:active:scale-[0.98]">{busy && pressed ? 'در حال ایجاد درخواست پرداخت…' : 'خرید اشتراک'}</button>
        </article>;
        });
      })}
    </div>
    <PurchaseAction onClick={() => {
      if (paymentGatewayReady) void checkout(validPlans.find(plan => plan.id === selected));
      else setAnnouncement(count => count + 1);
    }} />
    <div role="status" aria-atomic="true">
      {announcement > 0 && <p key={announcement} className="fixed inset-x-4 bottom-6 z-50 mx-auto w-fit rounded-2xl border border-[#8e3ff5]/70 bg-linear-to-l from-[#332053] to-[#211a2c] px-5 py-3 text-center text-sm text-white shadow-[0_8px_24px_#0008]">
        {gatewayNotice}
      </p>}
    </div>
    {notice && <p role="alert">{notice}</p>}
  </section>;
}
