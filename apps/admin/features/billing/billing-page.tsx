import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Icon, SidebarIcon } from '../../components/icon';
import { adminSessionCookie, isBillingId, loadBillingPlans, loadDashboard, loadFinancialOrders, type FinancialOrder } from '../../lib/server/api';
import { Plans } from './plan-dialog';
import styles from './billing.module.css';

const number = new Intl.NumberFormat('fa-IR');
const date = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeZone: 'Asia/Tehran' });
const orderStatuses: Record<FinancialOrder['status'], string> = {
  pending: 'در انتظار پرداخت',
  cancelled: 'لغوشده',
  expired: 'منقضی‌شده',
  paid_pending_activation: 'پرداخت‌شده، در انتظار فعال‌سازی',
  completed: 'تکمیل‌شده',
  refunded: 'بازپرداخت‌شده',
};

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

function Orders({ orders, cursor, nextCursor }: { orders: FinancialOrder[]; cursor?: string; nextCursor: string | null }) {
  return <>
    {orders.length === 0 ? <p className={styles.message}>سفارشی برای نمایش وجود ندارد.</p>
      : <div className={styles.tableScroll} role="region" tabIndex={0} aria-label="جدول سفارش‌های پرداخت">
        <table className={styles.table}>
          <thead><tr><th scope="col">پلن</th><th scope="col">کاربر</th><th scope="col">مبلغ سفارش</th>
            <th scope="col">تاریخ سفارش</th><th scope="col">وضعیت سفارش</th><th scope="col">شناسه سفارش</th></tr></thead>
          <tbody>{orders.map(order => <tr key={order.id}>
            <th scope="row"><bdi>{order.plan_name_snapshot}</bdi></th>
            <td>{order.user.deleted ? 'حساب حذف‌شده' : <bdi>{order.user.username}</bdi>}</td>
            <td><span className={order.amount_snapshot === '0' ? styles.zeroAmount : undefined}>
              <bdi>{number.format(BigInt(order.amount_snapshot))}</bdi> {order.unit_snapshot === 'toman' ? 'تومان' : <bdi>{order.unit_snapshot}</bdi>}
            </span></td>
            <td>{date.format(new Date(order.created_at))}</td>
            <td><span className={styles.pill} data-order={order.status}>{orderStatuses[order.status]}</span></td>
            <td><bdi className={styles.orderId}>{order.id}</bdi></td>
          </tr>)}</tbody>
        </table>
      </div>}
    {(cursor || nextCursor) && <nav className={styles.paging} aria-label="صفحه‌بندی پرداخت‌ها">
      {cursor && <Link href="/payments">صفحه اول</Link>}
      {nextCursor && <Link href={{ pathname: '/payments', query: { cursor: nextCursor } }}>بعدی</Link>}
    </nav>}
  </>;
}

function BillingError({ href }: { href: string }) {
  return <div className={styles.message}>
    <p role="alert">دریافت اطلاعات ممکن نشد.</p>
    <form action={href} method="get"><button type="submit" className={styles.primary}>تلاش دوباره</button></form>
  </div>;
}

export async function BillingPage({ section, cursor: rawCursor }: {
  section: 'subscriptions' | 'payments';
  cursor?: unknown;
}) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const cursor = isBillingId(rawCursor) ? rawCursor : undefined;
  if (rawCursor !== undefined && !cursor) redirect('/payments');

  const [dashboard, plans, orders] = await Promise.all([
    loadDashboard(token, '30d', 'current'),
    section === 'subscriptions' ? loadBillingPlans(token) : null,
    section === 'payments' ? loadFinancialOrders(token, cursor) : null,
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
          : <span className={unit && value === BigInt(0) ? styles.zeroAmount : undefined}>
              <bdi>{number.format(value)}</bdi>{unit && <small className={styles.unit}> {unit}</small>}
            </span>}</dd></div>
        <span className={'metric-icon ' + color}>{icon}</span>
      </div>)}
    </dl>
    <nav className={styles.tabs} aria-label="مدیریت اشتراک و پرداخت">
      <Link href="/subscriptions" aria-current={section === 'subscriptions' ? 'page' : undefined}>مدیریت اشتراک‌ها</Link>
      <Link href="/payments" aria-current={section === 'payments' ? 'page' : undefined}>پرداخت‌ها</Link>
    </nav>
    {plans?.status === 'ready' && <Plans plans={plans.data} />}
    {orders?.status === 'ready' && <Orders orders={orders.data.items} nextCursor={orders.data.nextCursor} cursor={cursor} />}
    {(plans?.status === 'unavailable' || orders?.status === 'unavailable') && <BillingError href={'/' + section} />}
  </div>;
}
