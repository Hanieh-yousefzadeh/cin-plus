import { Icon, type IconName } from '../../components/icon';
import type { loadDashboard } from '../../lib/server/api';
import { DashboardCharts, type GrowthRange, type RevenueMonth } from './charts';
import { RankedTable } from './ranked-table';

type Snapshot = Extract<Awaited<ReturnType<typeof loadDashboard>>, { status: 'ready' }>['snapshot'];

const metrics: { key: keyof Snapshot['metrics']; title: string; icon: IconName; color: string }[] = [
  { key: 'siteVisits', title: 'بازدید سایت', icon: 'eye', color: 'violet' },
  { key: 'activeSubscriptions', title: 'اشتراک‌های فعال', icon: 'crown', color: 'teal' },
  { key: 'newMembers', title: 'عضو جدید', icon: 'userAdd', color: 'blue' },
  { key: 'publishedTitles', title: 'محتوای منتشرشده', icon: 'play', color: 'orange' },
];
const number = new Intl.NumberFormat('en');
export function Dashboard({ snapshot, range, month }: { snapshot: Snapshot | null; range: GrowthRange; month: RevenueMonth }) {
  return <>
    <header className="account">
      <span className="avatar"><Icon name="user" /></span>
      <bdi>{snapshot?.admin.username ?? 'مدیر سین‌پلاس'}</bdi>
    </header>
    <h1 className="visually-hidden">داشبورد مدیریت</h1>
    {!snapshot && <form action="/" method="get" className="error dashboard-retry">
      <p role="alert">دریافت اطلاعات داشبورد ممکن نشد.</p>
      <input type="hidden" name="range" value={range} />
      <input type="hidden" name="month" value={month} />
      <button type="submit">تلاش دوباره</button>
    </form>}
    <dl className="metrics">
      {metrics.map(({ key, title, icon, color }) => {
        const value = snapshot?.metrics[key];
        return <div className="surface metric" key={key}>
          <div><dt>{title}</dt>
            <dd>{value === null || value === undefined
              ? <span className="metric-unavailable">در دسترس نیست</span>
              : <bdi>{number.format(value)}</bdi>}</dd>
          </div>
          <span className={'metric-icon ' + color}><Icon name={icon} /></span>
        </div>;
      })}
    </dl>
    <DashboardCharts points={snapshot?.growth.points ?? null} revenue={snapshot?.revenue ?? null} range={range} month={month} />
    <RankedTable titles={snapshot?.mostLiked ?? null} />
  </>;
}
