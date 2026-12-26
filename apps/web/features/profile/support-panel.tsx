'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { panelButton, panelField, profileViewerApi } from './requests-panel';

const endpoint = profileViewerApi + '/me/support/tickets';
type Ticket = { id: string; status: 'OPEN' | 'CLOSED'; created_at: string };
const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'medium', timeZone: 'Asia/Tehran' });

export function SupportPanel({ signedIn }: { signedIn: boolean }) {
  const [revision, setRevision] = useState(0);
  const [tickets, setTickets] = useState<Ticket[]>();
  const [readError, setReadError] = useState(false);
  const [result, setResult] = useState<'success' | 'error' | 'open'>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('Tickets unavailable');
      const data: { items: Ticket[] } = await response.json();
      if (!controller.signal.aborted) setTickets(data.items);
    }).catch(() => { if (!controller.signal.aborted) setReadError(true); });
    return () => controller.abort();
  }, [signedIn, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signedIn || busy) return;
    const form = event.currentTarget;
    const body = new FormData(form).get('body');
    setBusy(true);
    setResult(undefined);
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      if (response.status === 409) { setResult('open'); return; }
      if (!response.ok) throw new Error('Ticket creation failed');
      form.reset();
      setResult('success');
      setReadError(false);
      setRevision(value => value + 1);
    } catch { setResult('error'); } finally { setBusy(false); }
  }

  return <section aria-labelledby="support-title" className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 id="support-title" className="text-xl font-bold">پشتیبانی</h1>
      <Link href="/contact" className="cursor-pointer rounded text-sm text-[#d3b5ff] underline focus-visible:outline-2">تماس با ما</Link>
    </div>
    {!signedIn ? <p role="status">برای ثبت و مشاهدهٔ درخواست‌های پشتیبانی وارد حساب شوید.</p> : <>
      <form onSubmit={submit} className="space-y-4 rounded-2xl border border-white/10 bg-[#17171b] p-4 sm:p-6">
        <label className="block space-y-2"><span>پیام پشتیبانی</span><textarea name="body" required rows={5} maxLength={10000} disabled={busy} className={panelField} /></label>
        <button type="submit" disabled={busy || tickets?.some(ticket => ticket.status === 'OPEN')} className={panelButton}>{busy ? 'در حال ارسال…' : 'ثبت درخواست'}</button>
        {result && <p role={result === 'success' ? 'status' : 'alert'}>{result === 'success' ? 'درخواست ثبت شد.'
          : result === 'open' ? 'از قبل یک درخواست باز دارید.' : 'ثبت درخواست انجام نشد.'}</p>}
      </form>
      <h2 className="font-bold">درخواست‌های پشتیبانی</h2>
      {readError ? <div role="alert">دریافت درخواست‌ها انجام نشد. <button type="button" className="cursor-pointer underline"
        onClick={() => { setReadError(false); setRevision(value => value + 1); }}>تلاش دوباره</button></div>
        : !tickets ? <p role="status">در حال بارگیری…</p>
          : tickets.length === 0 ? <p role="status">هنوز درخواستی ثبت نشده است.</p>
            : <ul className="divide-y divide-white/10 rounded-2xl bg-[#17171b] px-4">
              {tickets.map(ticket => <li key={ticket.id} className="flex flex-wrap justify-between gap-3 py-3">
                <time dateTime={ticket.created_at}>{date.format(new Date(ticket.created_at))}</time>
                <span>{ticket.status === 'OPEN' ? 'باز' : 'بسته'}</span>
              </li>)}
            </ul>}
    </>}
  </section>;
}
