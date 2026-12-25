'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

export function MovieFiltersForm({ pathname, destinationPath = pathname, fixedGenre = false, applied, appliedSelectValues, appliedChips, className, children }: {
  pathname: '/movies' | '/series';
  destinationPath?: string;
  fixedGenre?: boolean;
  applied: boolean;
  appliedSelectValues: Record<string, string>;
  appliedChips: ReactNode;
  className: string;
  children: ReactNode;
}) {
  const [resetKey, setResetKey] = useState(0);
  const router = useRouter();

  return <>
    <div className="mb-6 flex min-h-10 flex-wrap items-center gap-3">
      <h2 className="text-[17.5px] text-[#FFFEFE]">جستجوی سریعتر</h2>
      {applied && <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
        {appliedChips}
        <Link href={pathname} className="inline-flex min-h-10 cursor-pointer items-center whitespace-nowrap rounded-lg border bg-[#272728] px-4  text-sm text-[#b38eea] border-[#7754AC] motion-safe:transition-colors"
          onClick={() => setResetKey(key => key + 1)}>
          حذف همه فیلتر ها
        </Link>
      </div>}
    </div>
    <form key={resetKey} action={destinationPath} method="get" className={className}
      onChange={event => {
        const control = event.target;
        if (destinationPath === pathname && pathname === '/series' && control instanceof HTMLSelectElement && control.name === 'type' && control.value === 'movie') {
          router.push('/movies');
        }
      }}
      onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const params = new URLSearchParams();
        for (const [key, value] of new FormData(form)) {
          if (typeof value === 'string' && value) params.append(key, value);
        }
        for (const [key, value] of Object.entries(appliedSelectValues)) {
          if (!params.get(key)) params.set(key, value);
        }
        params.delete('page');
        const chosenType = params.get('type');
        let destination = destinationPath;
        if (chosenType === 'movie' && pathname === '/series') destination = '/movies';
        else if (chosenType === 'series' && pathname === '/movies' && destinationPath !== pathname) destination = '/series';
        else if (fixedGenre && params.get('genre')) destination = pathname;
        if (destination.startsWith('/series') || (destinationPath !== pathname && destination !== '/movies')) params.delete('type');
        for (const select of form.querySelectorAll('select')) {
          select.value = '';
        }
        router.push(params.size ? destination + '?' + params.toString() : destination);
      }}>
      {children}
    </form>
  </>;
}

export function YearRangeFilter({ firstBuildYear, lastBuildYear, minimum, maximum, exactYear, className, chevron }: {
  firstBuildYear: number;
  lastBuildYear: number;
  minimum: number;
  maximum: number;
  exactYear: string | null;
  className: string;
  chevron: ReactNode;
}) {
  const [range, setRange] = useState([minimum, maximum]);
  const [edited, setEdited] = useState(false);
  const [min, max] = range;
  const active = min !== firstBuildYear || max !== lastBuildYear;
  const position = (year: number) => (year - firstBuildYear) / (lastBuildYear - firstBuildYear) * 100;

  return <details className="year-range-filter group relative min-w-0">
    <summary className={`${className} flex items-center`}>
      {edited || active || exactYear ? <span className="min-w-0 text-xs leading-tight">
        <bdi className="western-digits">{!edited && exactYear ? exactYear : min}</bdi>
        {' تا '}<bdi className="western-digits">{!edited && exactYear ? exactYear : max}</bdi>
      </span> : <span>سال ساخت</span>}
      {chevron}
    </summary>
    <div className="year-range-panel">
      <div className="mb-3 text-sm">
        سال <bdi className="western-digits">{!edited && exactYear ? exactYear : min}</bdi>
        {(edited || !exactYear) && <> تا <bdi className="western-digits">{max}</bdi></>}
      </div>
      <div dir="ltr" className="western-digits">
        <div className="year-range-slider">
          <div className="year-range-track" aria-hidden="true">
            <div className="year-range-fill" style={{ left: `${position(min)}%`, right: `${100 - position(max)}%` }} />
          </div>
          <input type="range" aria-label="حداقل سال ساخت" min={firstBuildYear} max={lastBuildYear} value={min}
            onChange={event => { setEdited(true); setRange([Math.min(event.currentTarget.valueAsNumber, max), max]); }} />
          <input type="range" aria-label="حداکثر سال ساخت" min={firstBuildYear} max={lastBuildYear} value={max}
            onChange={event => { setEdited(true); setRange([min, Math.max(event.currentTarget.valueAsNumber, min)]); }} />
        </div>
        <div className="flex justify-between text-xs"><span>{firstBuildYear}</span><span>{lastBuildYear}</span></div>
      </div>
    </div>
    {!edited && exactYear ? <input type="hidden" name="year" value={exactYear} />
      : active && <><input type="hidden" name="yearMin" value={min} /><input type="hidden" name="yearMax" value={max} /></>}
  </details>;
}
