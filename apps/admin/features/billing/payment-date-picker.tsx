'use client';

import { useId, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { Icon } from '../../components/icon';
import { jalaliMonth, paymentDay } from './payment-filters';

export function AutoPaymentSelect(props: ComponentPropsWithoutRef<'select'>) {
  return <select {...props} onChange={event => event.currentTarget.form?.requestSubmit()} />;
}

const dateLabel = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'medium', timeZone: 'UTC' });
const number = new Intl.NumberFormat('fa-IR');
const weekdays = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];

export function PaymentDatePicker({ from, to, today }: { from: string; to: string; today: string }) {
  const control = useId();
  const picker = useRef<HTMLDetailsElement>(null);
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const [bound, setBound] = useState<'from' | 'to'>('from');
  const [offset, setOffset] = useState(0);
  const firstDay = paymentDay(from);
  const lastDay = paymentDay(to);
  const [draftStart, setDraftStart] = useState(firstDay ? from : '');
  const [draftEnd, setDraftEnd] = useState(lastDay ? to : '');
  const active = bound === 'from' ? draftStart : draftEnd;
  const month = jalaliMonth(active || draftStart || draftEnd || today, offset);
  const summary = firstDay && lastDay ? `از ${dateLabel.format(firstDay)} تا ${dateLabel.format(lastDay)}` : '';

  function selectDay(value: string) {
    if (bound === 'from') {
      setDraftStart(value);
      setDraftEnd('');
      setOffset(0);
      setBound('to');
      return;
    }

    const start = fromInput.current;
    const end = toInput.current;
    const details = picker.current;
    if (!draftStart || value < draftStart || !start?.form || !end || !details) return;
    start.value = draftStart;
    end.value = value;
    details.open = false;
    start.form.requestSubmit();
  }

  return <details ref={picker} className={'relative col-span-2 min-w-0 ' + (summary ? 'lg:w-72' : 'lg:w-44')}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl bg-[#212121] px-4 text-sm">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01M16 17h.01" />
      </svg>
      <span className="min-w-0 flex-1 py-1.5">
        <span className={summary ? 'block text-xs leading-relaxed text-white/85' : 'block'}>{summary || 'تاریخ‌ها'}</span>
      </span>
      <span className="-rotate-90 scale-75"><Icon name="chevron" /></span>
    </summary>
    <input ref={fromInput} type="hidden" name="from" defaultValue={from} />
    <input ref={toInput} type="hidden" name="to" defaultValue={to} />
    <div className="absolute start-0 z-10 mt-2 w-72 max-w-[calc(100vw-6rem)] rounded-xl border border-white/15 bg-[#212121] p-3 shadow-xl" role="group" aria-labelledby={control}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        {(['from', 'to'] as const).map(key => <button key={key} type="button" aria-pressed={bound === key}
          disabled={key === 'to' && !draftStart}
          className="rounded-lg border border-white/15 bg-transparent p-2 text-xs aria-pressed:bg-[#523291] disabled:opacity-40"
          onClick={() => { setBound(key); setOffset(0); }}>{key === 'from' ? 'از تاریخ' : 'تا تاریخ'}</button>)}
      </div>
      <div className="mb-2 flex items-center justify-between gap-1">
        <button type="button" aria-label="ماه قبل" className="rotate-180 rounded-lg border-0 bg-transparent hover:bg-white/10"
          onClick={() => setOffset(value => value - 1)}><Icon name="chevron" /></button>
        <span id={control} aria-live="polite">{month.title}</span>
        <button type="button" aria-label="ماه بعد" className="rounded-lg border-0 bg-transparent hover:bg-white/10"
          onClick={() => setOffset(value => value + 1)}><Icon name="chevron" /></button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {weekdays.map(label => <span key={label} className="py-2 text-white/65">{label}</span>)}
        {Array.from({ length: month.leading }, (_, index) => <span key={index} aria-hidden="true" />)}
        {month.dates.map((value, index) => <button key={value} type="button" aria-pressed={value === active}
          aria-label={dateLabel.format(new Date(value + 'T00:00:00Z'))}
          disabled={bound === 'to' && value < draftStart}
          onClick={() => selectDay(value)} className="min-h-7 rounded-lg border-0 bg-transparent px-0 hover:bg-white/10 aria-pressed:bg-[#523291] disabled:opacity-40">
          {number.format(index + 1)}
        </button>)}
      </div>
      {active && <button type="button" className="mt-2 border-0 bg-transparent p-1 text-xs underline" onClick={() => {
        setDraftEnd('');
        if (bound === 'from') setDraftStart('');
      }}>
        پاک‌کردن این تاریخ
      </button>}
    </div>
  </details>;
}
