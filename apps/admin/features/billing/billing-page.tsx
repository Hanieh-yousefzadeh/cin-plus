import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Icon, SidebarIcon } from '../../components/icon';
import { adminSessionCookie, loadBillingPlans, loadDashboard, loadFinancialOrders } from '../../lib/server/api';
import type { readPaymentFilters } from './payment-filters';
import { PaymentFilters, PaymentsTable } from './payments-table';
import { Plans } from './plan-dialog';
import styles from './billing.module.css';

const number = new Intl.NumberFormat('fa-IR');
function ExpiredSubscriptionIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24">
    <path fill="currentColor" fillRule="evenodd"
      d="M6 4h12v2h-1c0 2.7-1.2 4.3-3.2 6 2 1.7 3.2 3.3 3.2 6h1v2H6v-2h1c0-2.7 1.2-4.3 3.2-6C8.2 10.3 7 8.7 7 6H6V4Zm3 2c0 2.2 1.1 3.5 3 5 1.9-1.5 3-2.8 3-5H9Z" />
  </svg>;
}

function RevenueIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="5.35" />
    <path d="M7 19.5A9 9 0 0 1 12 3m-2.2 1.8L12 3l-2.2-1.7M17 4.5A9 9 0 0 1 12 21m2.2-1.8L12 21l2.2 1.7" />
    <path d="M14 9.5h-2.7a1.25 1.25 0 0 0 0 2.5h1.4a1.25 1.25 0 0 1 0 2.5H10m2-6v7" />
  </svg>;
}

function BillingError({ href }: { href: string }) {
  return <div className={styles.message}>
    <p role="alert">دریافت اطلاعات ممکن نشد.</p>
    <form action={href} method="get"><button type="submit" className={styles.primary}>تلاش دوباره</button></form>
  </div>;
}

export async function BillingPage(props: { section: 'subscriptions' } | { section: 'payments'; filters: ReturnType<typeof readPaymentFilters> }) {
  const { section } = props;
  const filters = props.section === 'payments' ? props.filters : null;
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');

  const [dashboard, plans, orders] = await Promise.all([
    loadDashboard(token, '30d', 'current'),
    loadBillingPlans(token),
    filters && !filters.invalid ? loadFinancialOrders(token, filters.api) : null,
  ]);
  if (dashboard.status === 'expired' || plans?.status === 'expired' || orders?.status === 'expired') redirect('/login');
  const summary = dashboard.status === 'ready' ? dashboard.snapshot : null;
  const cards = [
    { title: 'اشتراک‌های فعال', value: summary?.metrics.activeSubscriptions ?? null, icon: <Icon name="crown" />, color: 'teal' },
    { title: 'اشتراک‌های منقضی‌شده', value: summary?.metrics.expiredSubscriptions ?? null, icon: <ExpiredSubscriptionIcon />, color: styles.expired },
    { title: 'درآمد خالص این ماه', value: summary ? BigInt(summary.revenue.netToman) : null, unit: 'تومان', icon: <RevenueIcon />, color: styles.revenue },
  ];
  return <div className={styles.page}>
    <header className="account">
      <span className="avatar"><Icon name="user" /></span>
      <bdi>{summary?.admin.username ?? 'مدیر سین‌پلاس'}</bdi>
    </header>
    <h1 className={styles.heading}><SidebarIcon name="crown" size={28} />اشتراک‌ها و پرداخت</h1>
    <dl className={'metrics ' + styles.metrics}>
      {cards.map(({ title, value, unit, icon, color }) => <div className="surface metric" key={title}>
        <div><dt>{title}</dt><dd>{value === null
          ? <span className="metric-unavailable">در دسترس نیست</span>
          : <span className={'flex items-center gap-x-2' + (unit && value === BigInt(0) ? ' ' + styles.zeroAmount : '')}>
              <bdi>{number.format(value)}</bdi>{unit && <small className={styles.unit}> {unit}</small>}
            </span>}</dd></div>
        <span className={'metric-icon ' + color}>{icon}</span>
      </div>)}
    </dl>
    <nav className={styles.tabs} aria-label="مدیریت اشتراک و پرداخت">
      <Link href="/subscriptions" aria-current={section === 'subscriptions' ? 'page' : undefined}>مدیریت اشتراک‌ها</Link>
      <Link href="/payments" aria-current={section === 'payments' ? 'page' : undefined}>پرداخت‌ها</Link>
    </nav>
    {section === 'subscriptions' && (plans.status === 'ready' ? <Plans plans={plans.data} /> : <BillingError href="/subscriptions" />)}
    {filters && <>
      <PaymentFilters key={filters.url.toString()} filters={filters} plans={plans.status === 'ready' ? plans.data : null} />
      {filters.invalid && <p role="alert" className={styles.message}>فیلترهای پرداخت نامعتبر هستند.</p>}
      {orders?.status === 'ready' && <PaymentsTable data={orders.data} filters={filters} />}
      {orders?.status === 'unavailable' && <BillingError href="/payments" />}
    </>}
  </div>;
}
