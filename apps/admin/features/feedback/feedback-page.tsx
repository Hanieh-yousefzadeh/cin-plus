import { cookies } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CatalogPagination } from '../../components/catalog-pagination';
import { Icon } from '../../components/icon';
import { JalaliDatePicker } from '../../components/jalali-date-picker';
import { adminSessionCookie, feedbackPhotoUrl, loadDashboard, loadFeedback } from '../../lib/server/api';
import { AutoPaymentSelect } from '../billing/payment-date-picker';
import { paymentDay } from '../billing/payment-filters';
import { FeedbackDialog } from './feedback-dialogs';

const path = '/requests-and-comments';
const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'short', timeZone: 'UTC' });
const number = new Intl.NumberFormat('fa-IR');
const tabs = [
  { key: 'requests', label: 'درخواست‌های کاربران' },
  { key: 'reviews', label: 'نظرات کاربران' },
] as const;
const statuses = {
  pending: ['در انتظار بررسی', 'bg-[#916000]'],
  approved: ['منتشر شده', 'bg-[#246233]'],
  accepted: ['تأیید شده', 'bg-[#246233]'],
  rejected: ['رد شده', 'bg-[#812422]'],
  deleted: ['حذف شده', 'bg-[#812422]'],
} as const;
const kinds = { movie: 'فیلم', series: 'سریال' } as const;
const selectField = 'flex min-h-12 min-w-0 items-center gap-2 rounded-xl bg-[#212121] px-4 text-sm lg:w-48';
const selectInput = 'min-w-0 flex-1 cursor-pointer border-0 bg-[#212121] text-white';

export async function FeedbackPage({ query }: { query: Record<string, string | string[] | undefined> }) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const tab = query.tab === 'reviews' ? 'reviews' : 'requests';
  const requests = tab === 'requests';
  const statusOptions = ['pending', 'approved', 'rejected'] as const;
  const status = statusOptions.find(option => option === query.status) ?? '';
  const kind = Object.keys(kinds).find(option => option === query.kind) ?? '';
  const page = typeof query.page === 'string' && /^[1-9]\d{0,8}$/.test(query.page) ? query.page : '1';
  const from = typeof query.from === 'string' && paymentDay(query.from) ? query.from : '';
  const to = typeof query.to === 'string' && paymentDay(query.to) && (!from || query.to >= from) ? query.to : '';
  const filters = new URLSearchParams();
  if (from) filters.set('from', from);
  if (to) filters.set('to', to);

  function href(target: typeof tab, next = 1, keepDates = true) {
    const params = new URLSearchParams(target === 'reviews' && keepDates ? filters : undefined);
    if (target === 'reviews' && !requests) {
      if (kind) params.set('kind', kind);
      if (status) params.set('status', status);
    }
    if (target === 'reviews') params.set('tab', target);
    if (next > 1) params.set('page', String(next));
    return params.size ? path + '?' + params : path;
  }

  const apiFilters = new URLSearchParams(requests ? undefined : filters);
  apiFilters.set('page', page);
  if (requests) apiFilters.set('limit', '5');
  if (!requests && kind) apiFilters.set('kind', kind);
  if (!requests && status) apiFilters.set('status', status);
  const [result, dashboard] = await Promise.all([
    loadFeedback(token, tab, apiFilters),
    loadDashboard(token, '30d', 'current'),
  ]);
  if (result.status === 'expired' || dashboard.status === 'expired') redirect('/login');
  const data = result.status === 'ready' ? result.data : null;

  return <div className="min-w-0">
    <header className="account">
      <span className="avatar"><Icon name="user" /></span>
      <bdi>{dashboard.status === 'ready' ? dashboard.snapshot.admin.username : 'مدیر سین‌پلاس'}</bdi>
    </header>
    <h1 className=" flex items-center gap-2 text-xl font-semibold"><Icon name="comment" />درخواست و نظرات کاربران</h1>
    <p className="mt-3 text-sm text-white/60">مشاهده و مدیریت درخواست‌ها و نظرات کاربران</p>
    <nav aria-label="درخواست و نظرات کاربران" className="my-8 flex flex-wrap gap-3 sm:gap-6">
      {tabs.map(({ key, label }) => <Link key={key} href={href(key)} aria-current={key === tab ? 'page' : undefined}
        className="rounded-lg px-4 py-3 font-medium hover:bg-white/10 aria-[current=page]:bg-[#702bc7]">{label}</Link>)}
    </nav>
    {!requests && <form key={tab + ':' + apiFilters} action={path} method="get" className="mb-8 grid grid-cols-2 items-center gap-3 lg:flex lg:flex-wrap">
      <input type="hidden" name="tab" value="reviews" />
      <label className={selectField}>محتوا
        <AutoPaymentSelect name="kind" defaultValue={kind} className={selectInput}>
          <option value="">همه</option>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </AutoPaymentSelect>
      </label>
      <label className={selectField}>وضعیت
        <AutoPaymentSelect name="status" defaultValue={status} className={selectInput}>
          <option value="">همه</option>
          {statusOptions.map(value => <option key={value} value={value}>{statuses[value][0]}</option>)}
        </AutoPaymentSelect>
      </label>
      <JalaliDatePicker from={from} to={to} today={new Date().toISOString().slice(0, 10)} />
      {(from || to) && <Link href={href(tab, 1, false)} className="rounded-xl border border-white/20 bg-[#212121] px-4 py-3 text-sm">
        پاک‌کردن تاریخ‌ها <span aria-hidden="true">×</span>
      </Link>}
    </form>}
    {requests && <h2 id="feedback-requests-heading" className="mb-4 flex min-h-[72px] items-center gap-2 rounded-2xl bg-[#212121] px-5 text-base font-medium">
      <span className="text-[#803cff]"><Icon name="user" /></span>{tabs[0].label}
    </h2>}
    {!data ? <div className="rounded-xl bg-[#212121] p-6" role="alert">
      <p>دریافت اطلاعات ممکن نشد.</p><Link className="mt-2 inline-block underline" href={href(tab, Number(page))}>تلاش دوباره</Link>
    </div> : !data.items.length ? <p className="rounded-xl bg-[#212121] p-6">موردی یافت نشد.</p> : <>
      {requests ? <ul aria-labelledby="feedback-requests-heading" className="m-0 grid list-none gap-6 p-0 md:gap-8">
        {data.items.map(item => {
          if (!('normalized_title' in item)) return null;
          const [label, tone] = statuses[item.status];
          return <li key={item.id}>
            <article className="rounded-2xl bg-[#18171f] p-4 md:p-6">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#332046] pb-4 md:pt-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>تعداد درخواست: {number.format(item.requestCount)}</span>
                  <span className={'rounded-full px-3 py-2 ' + tone}>{label}</span>
                </div>
                <time dateTime={item.created_at} className="text-sm md:px-4">{date.format(new Date(item.created_at))}</time>
              </header>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-2">
                  <h3 className="m-0 min-w-0 break-words text-lg font-medium md:text-xl">
                    {kinds[item.kind]} <bdi>{item.normalized_title}</bdi>
                  </h3>
                  {item.year !== null && <p className="text-sm">سال انتشار: {number.format(item.year)}</p>}
                </div>
                {item.status === 'pending'
                  && <FeedbackDialog kind="requests" id={item.id} subject={item.normalized_title} status={item.status} />}
              </div>
            </article>
          </li>;
        })}
      </ul> : <section aria-labelledby="feedback-reviews-heading">
        <h2 id="feedback-reviews-heading" className="mb-4 flex min-h-18 items-center gap-2 rounded-2xl bg-[#212121] px-5 text-base font-medium">
          <span className="text-[#803cff]"><Icon name="comment" /></span>{tabs[1].label}
        </h2>
        <ul className="m-0 grid list-none gap-6 p-0 md:gap-8">
          {data.items.map(item => {
            if (!('body' in item)) return null;
            const status = item.deleted_at ? 'deleted' : item.moderation_status;
            const [label, tone] = statuses[status];
            const photo = feedbackPhotoUrl(item.profilePhotoUrl);
            const phone = item.phoneNumber?.trim();
            const release = item.releaseDate ? paymentDay(item.releaseDate) : null;
            return <li key={item.id}>
              <article className="rounded-2xl bg-[#18171f] p-4 md:p-6">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#332046] pb-4 md:pt-2">
                  <div className="flex items-center gap-4">
                    {photo && <Image src={photo} alt="" width={56} height={56} unoptimized
                      className="size-12 shrink-0 rounded-full object-cover md:size-14" />}
                    <div>
                      <span>کاربر <bdi title={item.account_id} className="text-white/70">{item.account_id.slice(0, 8)}</bdi></span>
                      {phone && <bdi dir="ltr" className="mt-1 block text-xs text-white/60">{phone}</bdi>}
                    </div>
                  </div>
                  <time dateTime={item.created_at} className="text-sm md:px-4">{date.format(new Date(item.created_at))}</time>
                </header>
                <div className="my-5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <p className="text-base font-medium md:text-lg">شناسهٔ محتوا <bdi title={item.catalog_item_id}>{item.catalog_item_id.slice(0, 8)}</bdi></p>
                    {release && <p className="text-sm">تاریخ انتشار: <time dateTime={release.toISOString().slice(0, 10)}>{date.format(release)}</time></p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className={'rounded-full px-3 py-2 ' + tone}>{label}</span>
                    {status !== 'deleted' && <FeedbackDialog kind="reviews" id={item.id} subject={item.body} status={status} />}
                  </div>
                </div>
                <p className="mb-4 flex items-center gap-2"><span className="text-[#803cff]"><Icon name="comment" /></span>متن نظر</p>
                <p dir="auto" className="m-0 min-h-19.5 whitespace-pre-wrap wrap-break-word rounded-xl bg-[#131219] px-4 py-5 leading-relaxed md:px-6">
                  {item.body}
                </p>
              </article>
            </li>;
          })}
        </ul>
      </section>}
      {data.pageCount > 1 && <CatalogPagination page={data.page} pageCount={data.pageCount} href={next => href(tab, next)} />}
    </>}
  </div>;
}
