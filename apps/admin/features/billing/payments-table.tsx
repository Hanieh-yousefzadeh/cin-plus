import Link from 'next/link';
import { Icon } from '../../components/icon';
import { CatalogPagination } from '../../components/catalog-pagination';
import type { BillingPlan, OrderPage } from '../../lib/server/api';
import { paymentHref, paymentStatuses, type readPaymentFilters } from './payment-filters';
import { AutoPaymentSelect, PaymentDatePicker } from './payment-date-picker';

type Filters = ReturnType<typeof readPaymentFilters>;
const field = 'min-h-12 rounded-xl bg-[#212121] px-4 text-sm text-white';
const number = new Intl.NumberFormat('fa-IR');
const date = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeZone: 'Asia/Tehran' });
const tones = { complete: 'bg-[#246438]', inactive: 'bg-[#832824]', pending: 'bg-[#38343d]' };

export function PaymentFilters({ filters, plans }: { filters: Filters; plans: BillingPlan[] | null }) {
  const { values } = filters;
  return <form action="/payments" method="get" className="mb-8 grid grid-cols-2 items-start gap-3 text-white lg:flex lg:flex-wrap lg:gap-8">
    <div className={field + ' col-span-2 flex w-full items-center gap-2 lg:w-66'}>
      <label className="visually-hidden" htmlFor="payment-search">شناسه سفارش یا مرجع پرداخت</label>
      <input id="payment-search" name="q" defaultValue={values.q} maxLength={512} type="search"
        placeholder="شناسه سفارش یا مرجع پرداخت…" className="min-w-0 flex-1 border-0 bg-transparent text-xs" />
      <button type="submit" className="grid size-8 shrink-0 place-items-center rounded-lg border-0 bg-transparent hover:bg-white/10"
        aria-label="جستجو در پرداخت‌ها">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>
      </button>
    </div>
    <label className={field + ' flex min-w-0 items-center gap-2 lg:w-42'}>وضعیت
      <AutoPaymentSelect name="status" defaultValue={values.status} className="min-w-0 flex-1 cursor-pointer border-0 bg-[#212121] text-white">
        <option value="">همه</option>
        {Object.entries(paymentStatuses).map(([key, status]) => <option key={key} value={key}>{status.label}</option>)}
      </AutoPaymentSelect>
    </label>
    <label className={field + ' flex min-w-0 items-center gap-2 lg:w-42'}>نوع اشتراک
      <AutoPaymentSelect name="planId" defaultValue={values.planId} disabled={!plans}
        className="min-w-0 flex-1 cursor-pointer border-0 bg-[#212121] text-white">
        <option value="">{plans ? 'همه' : 'در دسترس نیست'}</option>
        {plans?.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
      </AutoPaymentSelect>
    </label>
    <PaymentDatePicker from={values.from} to={values.to} today={new Date().toISOString().slice(0, 10)} />
    {filters.url.size > 0 && <Link href="/payments"
      className="col-span-2 inline-flex min-h-12 items-center justify-center gap-2 justify-self-start rounded-xl border border-white/30 bg-[#212121] px-4 text-sm hover:border-[#9747ff] hover:bg-[#302b38]">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
      پاک‌کردن فیلترها
    </Link>}
  </form>;
}

export function PaymentsTable({ data, filters }: { data: OrderPage; filters: Filters }) {
  const { items: orders, page, pageCount, pageSize } = data;
  return <>
    {orders.length === 0 ? <p className="rounded-xl bg-[#212121] p-6 text-center">سفارشی برای نمایش وجود ندارد.</p>
      : <div className="max-w-full overflow-x-auto rounded-t-xl" role="region" aria-label="جدول سفارش‌های پرداخت" tabIndex={0}>
        <table className="w-full min-w-150 border-collapse bg-[#1c1c1c] text-center text-sm text-white">
          <thead className="border-b border-[#818181] bg-[#212121]">
            <tr>{['ردیف', 'کاربر', 'نوع اشتراک', 'وضعیت سفارش', 'جزئیات'].map(label =>
              <th key={label} scope="col" className="px-4 py-6 font-medium">{label}</th>)}</tr>
          </thead>
          <tbody>{orders.map((order, index) => {
            const status = paymentStatuses[order.status];
            return <tr key={order.id} className="border-b border-[#4d4d4d] last:border-0">
              <td className="px-4 py-6">{number.format((page - 1) * pageSize + index + 1)}</td>
              <th scope="row" className="px-4 py-6 text-start font-normal">
                <span className="flex items-center gap-4"><span className="avatar"><Icon name="user" /></span>
                  {order.user.deleted ? 'حساب حذف‌شده' : <bdi>{order.user.username}</bdi>}</span>
              </th>
              <td className="px-4 py-6"><bdi className="inline-block rounded-full border border-white px-5 py-2">{order.plan_name_snapshot}</bdi></td>
              <td className="px-4 py-6"><span className={'inline-block rounded-full px-4 py-2 ' + tones[status.tone]}>{status.label}</span></td>
              <td className="px-4 py-6"><details>
                <summary className="cursor-pointer">جزئیات سفارش</summary>
                <p className="mt-2 whitespace-nowrap"><bdi>{number.format(BigInt(order.amount_snapshot))}</bdi> {order.unit_snapshot === 'toman' ? 'تومان' : <bdi>{order.unit_snapshot}</bdi>}</p>
                <p>{date.format(new Date(order.created_at))}</p>
                <bdi className="font-mono text-xs">{order.id}</bdi>
              </details></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    {orders.length > 0 && pageCount > 1 && <CatalogPagination page={page} pageCount={pageCount}
      replace={Boolean(filters.values.q)} href={target => paymentHref(filters, target)} />}
  </>;
}
