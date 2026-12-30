export const paymentStatuses = {
  pending: { label: 'در انتظار پرداخت', tone: 'pending' },
  cancelled: { label: 'لغوشده', tone: 'inactive' },
  expired: { label: 'منقضی‌شده', tone: 'inactive' },
  paid_pending_activation: { label: 'پرداخت‌شده، در انتظار فعال‌سازی', tone: 'pending' },
  completed: { label: 'تکمیل‌شده', tone: 'complete' },
  refunded: { label: 'بازپرداخت‌شده', tone: 'inactive' },
} as const;

export type PaymentStatus = keyof typeof paymentStatuses;
export type PaymentSearchParams = Record<string, string | string[] | undefined>;

export function isBillingId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function paymentDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? date : null;
}

const persianDay = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { day: 'numeric', timeZone: 'UTC' });
const monthTitle = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: 'long', timeZone: 'UTC' });
const dayMs = 86400000;

export function jalaliMonth(anchor: string, offset = 0) {
  const date = paymentDay(anchor) ?? new Date();
  const midnight = paymentDay(date.toISOString().slice(0, 10)) ?? date;
  const start = (value: Date) => new Date(value.valueOf() - (Number(persianDay.format(value)) - 1) * dayMs);
  let first = start(midnight);
  for (let remaining = offset; remaining !== 0; remaining -= Math.sign(remaining)) {
    first = start(new Date(first.valueOf() + (remaining > 0 ? 32 : -1) * dayMs));
  }
  const next = start(new Date(first.valueOf() + 32 * dayMs));
  return {
    title: monthTitle.format(first),
    leading: (first.getUTCDay() + 1) % 7,
    dates: Array.from({ length: (next.valueOf() - first.valueOf()) / dayMs },
      (_, index) => new Date(first.valueOf() + index * dayMs).toISOString().slice(0, 10)),
  };
}

export function readPaymentFilters(query: PaymentSearchParams) {
  const fields = ['q', 'status', 'planId', 'from', 'to', 'page'] as const;
  const read = (key: typeof fields[number]) => typeof query[key] === 'string' ? query[key] : '';
  const q = read('q').trim().normalize('NFC');
  const status = read('status');
  const planId = read('planId');
  const from = read('from');
  const to = read('to');
  const page = read('page');
  const firstDay = paymentDay(from);
  const lastDay = paymentDay(to);
  const end = lastDay ? new Date(lastDay.valueOf() + 86400000).toISOString() : '';
  const invalid = fields.some(key => Array.isArray(query[key])) || q.length > 512 || !q.isWellFormed()
    || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(q) || !!(status && !Object.hasOwn(paymentStatuses, status))
    || !!(planId && !isBillingId(planId)) || !!(page && !/^[1-9]\d{0,8}$/.test(page))
    || !!(from && !firstDay) || !!(to && (!lastDay || end.length !== 24)) || !!(from && to && from > to);
  const values = { q, status, planId, from, to };
  const url = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
  const api = new URLSearchParams({ limit: '25', page: page || '1' });
  if (!invalid) {
    if (q) api.set(isBillingId(q) ? 'orderId' : 'reference', q);
    if (status) api.set('status', status);
    if (planId) api.set('planId', planId);
    if (firstDay) api.set('from', firstDay.toISOString());
    if (end) api.set('to', end);
  }
  return { values, url, api, invalid };
}

export function paymentHref(filters: ReturnType<typeof readPaymentFilters>, page = 1) {
  const params = new URLSearchParams(filters.url);
  if (page > 1) params.set('page', String(page));
  return params.size ? '/payments?' + params : '/payments';
}
