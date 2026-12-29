'use client';

import { useEffect, useRef, useState } from 'react';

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
const planRankIcons = {
  one_month: {
    viewBox: '220 58 30 30', color: '#E6E6E6',
    paths: [
      'M225.667 84.4997H244.333M235 61.833L240.333 69.833L247 64.4997L245.129 74.7877C244.906 76.0163 244.258 77.1276 243.299 77.9277C242.341 78.7279 241.131 79.1662 239.883 79.1663H230.117C228.869 79.1662 227.659 78.7279 226.701 77.9277C225.742 77.1276 225.094 76.0163 224.871 74.7877L223 64.4997L229.667 69.833L235 61.833Z',
    ],
  },
  three_months: {
    viewBox: '223 58 30 30', color: '#EAD9FF',
    paths: [
      'M239.109 61.0936L243.636 67.8843L249.167 63.459C249.379 63.2906 249.638 63.1908 249.908 63.1729C250.179 63.155 250.448 63.2198 250.681 63.3587C250.914 63.4976 251.099 63.704 251.212 63.9505C251.324 64.1971 251.359 64.4721 251.312 64.739L249.441 75.0256C249.162 76.5617 248.353 77.9511 247.154 78.9516C245.956 79.9521 244.444 80.5002 242.883 80.5003H233.117C231.556 80.5002 230.044 79.9521 228.846 78.9516C227.647 77.9511 226.838 76.5617 226.559 75.0256L224.688 64.739C224.64 64.4719 224.675 64.1964 224.787 63.9495C224.9 63.7025 225.085 63.4957 225.318 63.3566C225.551 63.2176 225.821 63.1529 226.092 63.1712C226.362 63.1894 226.621 63.2898 226.833 63.459L232.364 67.8843L236.891 61.0936C237.012 60.911 237.177 60.7613 237.371 60.6577C237.564 60.5542 237.781 60.5 238 60.5C238.22 60.5 238.436 60.5542 238.629 60.6577C238.823 60.7613 238.988 60.911 239.109 61.0936ZM247.333 83.167C247.687 83.167 248.026 83.3074 248.276 83.5575C248.526 83.8075 248.667 84.1467 248.667 84.5003C248.667 84.8539 248.526 85.1931 248.276 85.4431C248.026 85.6932 247.687 85.8336 247.333 85.8336H228.667C228.313 85.8336 227.974 85.6932 227.724 85.4431C227.474 85.1931 227.333 84.8539 227.333 84.5003C227.333 84.1467 227.474 83.8075 227.724 83.5575C227.974 83.3074 228.313 83.167 228.667 83.167H247.333Z',
    ],
  },
  one_year: {
    viewBox: '217.5 57.5 30 30', color: '#EAD9FF',
    paths: [
      'M219.502 67.411L224.844 61.615C224.978 61.4725 225.14 61.3592 225.319 61.2821C225.499 61.205 225.693 61.1658 225.888 61.167H239.112C239.308 61.1658 239.501 61.205 239.681 61.2821C239.861 61.3592 240.022 61.4725 240.156 61.615L245.498 67.411C245.717 67.644 245.838 67.9531 245.833 68.2731C245.829 68.593 245.7 68.8987 245.475 69.1257L233 83.267C232.938 83.338 232.861 83.3948 232.774 83.4337C232.688 83.4726 232.595 83.4927 232.5 83.4927C232.406 83.4927 232.312 83.4726 232.226 83.4337C232.14 83.3948 232.063 83.338 232 83.267L219.526 69.1257C219.3 68.8987 219.171 68.593 219.167 68.2731C219.163 67.9531 219.283 67.644 219.502 67.411Z',
      'M227.167 69.834L232.5 75.834L237.834 69.834',
    ],
  },
};

function PlanRankIcon({ term }: { term: keyof typeof planRankIcons }) {
  const { viewBox, color, paths } = planRankIcons[term];
  const filled = term === 'three_months';
  return <svg aria-hidden="true" viewBox={viewBox} fill={filled ? color : 'none'} stroke={filled ? 'none' : color}
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-7">
    {paths.map(path => <path key={path} d={path} />)}
  </svg>;
}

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
const benefits = ['کیفیت پخش تا 4K', 'دسترسی به هزاران فیلم', 'دوبله و زیرنویس به زبان‌های مختلف', 'تماشای آنلاین'];
type Plan = { id: string; name: string; term: string; priceToman: string };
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
  const priceMismatch = (plan: Plan) => plan.term === 'three_months' && plan.priceToman !== threeMonthPriceToman;
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(0), 4500);
    return () => clearTimeout(timer);
  }, [announcement]);

  async function checkout(selectedPlan: Plan | undefined) {
    if (!selectedPlan || priceMismatch(selectedPlan) || running.current) return;
    running.current = true;
    setBusy(true);
    setNotice('');
    let redirecting = false;
    try {
      const { id, priceToman } = selectedPlan;
      const retryKeys = keys.current.get(id) ?? { order: crypto.randomUUID(), attempt: crypto.randomUUID() };
      keys.current.set(id, retryKeys);
      const order = await checkoutRequest('', retryKeys.order, { planId: id });
      if (order.planId !== id || order.priceToman !== priceToman || order.unit !== 'toman') {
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
        const entries: (Plan | undefined)[] = matches.length ? matches : [undefined];
        return entries.map(plan => {
        const selectionId = plan?.id ?? card.term;
        const pressed = selected === selectionId;
        const price = card.term === 'three_months' ? threeMonthPriceToman : plan?.priceToman ?? card.previewPrice;
        return <article key={selectionId} data-selected={pressed} className={`relative isolate flex min-w-0 flex-col gap-6 rounded-3xl border border-white/20 bg-linear-to-br ${card.surface} ${card.border} p-6 ${cardInteraction}`}>
          <div className="flex items-center justify-between gap-2">
            <PlanRankIcon term={card.term} />
            <bdi className="rounded-full border border-white/35 px-3 py-1 text-xs">{card.badge}</bdi>
          </div>
          <div><h2>{plan?.name ?? card.title}</h2><p className="mt-2 font-bold">{formatPrice.format(BigInt(price))} تومان</p>
            {plan && priceMismatch(plan) && <p className="mt-2 text-sm">قیمت طرح در سامانه با قیمت سه‌ماهه مطابقت ندارد. خرید متوقف است.</p>}
          </div>
          <ul className="space-y-2 text-sm text-white/85">
            {benefits.map(benefit => <li key={benefit}><span aria-hidden="true">✓ </span>{benefit}</li>)}
          </ul>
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
