import Link from 'next/link';
import { Icon } from '../../components/icon';

export const growthOptions = [
  { value: '1y', label: 'یک‌سال' },
  { value: '6m', label: '۶ ماه اخیر' },
  { value: '3m', label: '۳ ماه اخیر' },
  { value: '30d', label: '۳۰ روز اخیر' },
] as const;

export const revenueOptions = [
  { value: 'current', label: 'ماه جاری' },
  { value: 'previous', label: 'ماه قبل' },
] as const;

export type GrowthRange = typeof growthOptions[number]['value'];
export type RevenueMonth = typeof revenueOptions[number]['value'];
type Point = { date: string; registrations: number };
type Revenue = { grossToman: string; netToman: string; previousNetToman: string;
  topPlan: { name: string; share: number } | null };
const number = new Intl.NumberFormat('fa-IR');
const day = new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function dashboardHref(range: GrowthRange, month: RevenueMonth) {
  return '/?' + new URLSearchParams({ range, month });
}

function ChartTitle({ id, children }: { id: string; children: string }) {
  return <h2 className="dashboard-heading" id={id}>{children}</h2>;
}

function GrowthPlot({ points }: { points: Point[] }) {
  const left = 74;
  const right = 625;
  const top = 14;
  const bottom = 247;
  const highest = Math.max(0, ...points.map(point => point.registrations));
  const step = Math.max(1, Math.ceil(highest / 4));
  const coordinates = points.map((point, index) => ({
    x: left + (right - left) * index / Math.max(1, points.length - 1),
    y: bottom - (bottom - top) * point.registrations / (step * 4),
  }));
  const line = coordinates.map(({ x, y }, index) => {
    if (!index) return `M ${x} ${y}`;
    const previous = coordinates[index - 1];
    const middle = (previous.x + x) / 2;
    return `C ${middle} ${previous.y}, ${middle} ${y}, ${x} ${y}`;
  }).join(' ');
  const label = (date: string) => day.format(new Date(date + 'T00:00:00Z'));
  return <figure className="growth-plot">
    <svg viewBox="0 0 655 282" role="img" aria-labelledby="registration-chart-title" className="chart-svg">
      <title id="registration-chart-title">نمودار ثبت‌نام کاربران در بازهٔ انتخاب‌شده</title>
      <defs><linearGradient id="registration-fill" x2="0" y2="1">
        <stop offset="0" stopColor="#183499" stopOpacity=".77" />
        <stop offset="1" stopColor="#183499" stopOpacity=".13" />
      </linearGradient></defs>
      {[0, 1, 2, 3, 4].map(tick => {
        const y = bottom - (bottom - top) * tick / 4;
        return <g key={tick}>
          <line x1={left} x2={right} y1={y} y2={y} />
          <text x={42} y={y + 5} textAnchor="end">{number.format(tick * step)}</text>
        </g>;
      })}
      {coordinates.map(({ x }, index) => <g key={points[index].date}>
        <line x1={x} x2={x} y1={top} y2={bottom} />
        <text className="chart-date" x={x} y={272} textAnchor="middle">{label(points[index].date)}</text>
      </g>)}
      {coordinates.length > 0 && <>
        <path d={`${line} L ${coordinates.at(-1)?.x} ${bottom} H ${left} Z`} fill="url(#registration-fill)" />
        <path d={line} fill="none" stroke="#2450d7" strokeWidth="2" />
        {coordinates.map(({ x, y }, index) => <circle key={points[index].date} cx={x} cy={y} r="4" fill="#2850d0">
          <title>{`${label(points[index].date)} · ${number.format(points[index].registrations)}`}</title>
        </circle>)}
      </>}
    </svg>
    <figcaption className="visually-hidden">
      {points.map(point => <span key={point.date}>{label(point.date)} · {number.format(point.registrations)} ثبت‌نام. </span>)}
    </figcaption>
  </figure>;
}

function GrowthChart({ points, range, month }: { points: Point[] | null; range: GrowthRange; month: RevenueMonth }) {
  return <section className="surface chart growth-chart" aria-labelledby="growth-title">
    <ChartTitle id="growth-title">روند عضویت کاربران و بازدیدها</ChartTitle>
    <div className="growth-controls">
      <ul className="chart-legend">
        <li><span className="chart-dot registration-dot" />کاربران</li>
        <li title="آمار بازدید در دسترس نیست"><span className="chart-dot visits-dot" />بازدیدها <span className="visually-hidden">در دسترس نیست</span></li>
      </ul>
      <nav className="chart-periods" aria-label="بازهٔ عضویت">
        {growthOptions.map(option => <Link href={dashboardHref(option.value, month)} key={option.value}
          scroll={false} prefetch={false} aria-current={option.value === range ? 'true' : undefined}>
          {option.label}
        </Link>)}
      </nav>
    </div>
    {points ? <GrowthPlot points={points} /> : <p className="chart-unavailable">آمار عضویت در دسترس نیست.</p>}
  </section>;
}

function Money({ value }: { value: string }) {
  return <strong className="display-amount"><bdi>{number.format(BigInt(value))}</bdi> <span>تومان</span></strong>;
}

function RevenueChart({ data, range, month }: { data: Revenue | null; range: GrowthRange; month: RevenueMonth }) {
  const zero = BigInt(0);
  const hundred = BigInt(100);
  const gross = BigInt(data?.grossToman ?? '0');
  const net = BigInt(data?.netToman ?? '0');
  const previous = BigInt(data?.previousNetToman ?? '0');
  const retained = gross > zero && net > zero ? Math.min(100, Number(net * hundred / gross)) : 0;
  const change = previous > zero ? (net - previous) * hundred / previous : null;
  return <section className="surface chart revenue-chart" aria-labelledby="revenue-title">
    <div className="revenue-header">
      <ChartTitle id="revenue-title">آمار درآمد</ChartTitle>
      <details className="revenue-period">
        <summary>{revenueOptions.find(option => option.value === month)?.label}<Icon name="chevron" /></summary>
        <nav aria-label="بازهٔ درآمد">
          {revenueOptions.map(option => <Link href={dashboardHref(range, option.value)} key={option.value}
            scroll={false} prefetch={false} aria-current={option.value === month ? 'true' : undefined}>
            {option.label}
          </Link>)}
        </nav>
      </details>
    </div>
    {data ? <div className="revenue-body">
      <div className="revenue-breakdown">
        <div className="revenue-block">
          <h3><Icon name="crown" />درآمد اشتراک‌ها</h3>
          <div className="revenue-values"><Money value={data.netToman} />
            {change !== null && <span className="revenue-change" data-negative={change < zero}
              title="تغییر درآمد خالص نسبت به ماه پیش از بازه"><bdi>{change >= zero ? '↑' : '↓'} {number.format(change < zero ? -change : change)}٪</bdi></span>}
          </div>
          <progress value={retained} max={100} aria-label="سهم درآمد خالص از مبلغ دریافتی" />
        </div>
        <div className="revenue-block">
          <h3><Icon name="trending" />پرتقاضاترین اشتراک</h3>
          {data.topPlan ? <>
            <div className="revenue-values top-plan">
              <span className="plan-icon"><Icon name="crown" /></span>
              <bdi>{data.topPlan.name}</bdi>
              <span className="plan-share">{number.format(data.topPlan.share)}٪ از خریدها</span>
            </div>
            <progress className="plan-progress" value={data.topPlan.share} max={100} aria-label="سهم از خریدهای اشتراک" />
          </> : <p className="metric-unavailable">خرید اشتراکی در این بازه ثبت نشده است.</p>}
        </div>
      </div>
      <div className="revenue-ring">
        <svg viewBox="0 0 244 244" aria-hidden="true">
          <defs><linearGradient id="revenue-ring-fill" x2="1" y2="1">
            <stop offset="0" stopColor="#4912bd" /><stop offset="1" stopColor="#7828ed" />
          </linearGradient></defs>
          <circle cx="122" cy="122" r="108" className="ring-track" />
          {retained > 0 && <circle cx="122" cy="122" r="108" className="ring-value"
            stroke="url(#revenue-ring-fill)" pathLength="100" strokeDasharray={`${retained} 100`} transform="rotate(-70 122 122)" />}
        </svg>
        <div className="ring-label"><span>کل درآمد خالص</span><Money value={data.netToman} /></div>
      </div>
    </div> : <p className="chart-unavailable">آمار درآمد در دسترس نیست.</p>}
  </section>;
}

export function DashboardCharts({ points, revenue, range, month }: {
  points: Point[] | null; revenue: Revenue | null; range: GrowthRange; month: RevenueMonth;
}) {
  return <div className="charts">
    <RevenueChart data={revenue} range={range} month={month} key={month} />
    <GrowthChart points={points} range={range} month={month} />
  </div>;
}
