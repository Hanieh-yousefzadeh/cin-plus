'use client';

import Image from 'next/image';
import { useState, type FormEvent } from 'react';

export const profileViewerApi = '/api/viewer/movie-details';
export const panelField = 'w-full rounded-xl border border-white/10 bg-[#18181b] p-3 text-white focus-visible:outline-2 focus-visible:outline-[#bca3f5]';
export const panelButton = 'cursor-pointer rounded-xl bg-[#51367a] px-5 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bca3f5] disabled:cursor-default disabled:opacity-55';

const requestField = panelField + ' border-transparent px-4 sm:px-6';

const requestIcons = {
  reel: 'M12 22a10 10 0 1 1 10-10M12 2h9a2 2 0 0 1 0 4h-1M8 9h.01M14 7h.01M17 13h.01M11 17h.01M6 15h.01',
  title: 'M3 9h18v12H3zM3 9l-1-5 18-3 1 5L3 9Zm5-6 3 4m3-5 3 4',
  kind: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  year: 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4',
  description: 'M4 5h16M4 10h16M4 15h16M4 20h10',
  chevron: 'm6 9 6 6 6-6',
} as const;

function RequestIcon({ name }: { name: keyof typeof requestIcons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0"><path d={requestIcons[name]} /></svg>;
}

export function RequestsPanel({ signedIn }: { signedIn: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'success' | 'error'>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !signedIn) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const year = String(values.get('year') ?? '');
    setBusy(true);
    setResult(undefined);
    try {
      const response = await fetch(profileViewerApi + '/me/content-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: values.get('title'), kind: values.get('kind'),
          year: year ? Number(year) : null, description: values.get('description') || null }),
      });
      if (!response.ok) throw new Error('Request failed');
      form.reset();
      setResult('success');
    } catch { setResult('error'); } finally { setBusy(false); }
  }

  return <section aria-labelledby="requests-title" className="min-w-0 px-1 py-2 sm:px-2 sm:py-3">
    <Image src="/cin-plus.svg" alt="" width={132} height={52} className="h-auto w-24 sm:w-33" unoptimized />
    <h1 id="requests-title" className="mt-8 text-2xl leading-tight font-bold sm:mt-12 sm:text-[30px]">درخواست فیلم جدید</h1>
    <p className="mt-4 max-w-xl text-sm leading-7 text-white/65">
      اگه فیلم یا سریالی هست که دوست داری در سین‌پلاس ببینی، همین حالا درخواست بده.
      <br className="hidden sm:block" /> ما به‌دنبال محتوای خوب هستیم و پیشنهاد شما برای ما ارزشمند است.
    </p>
    {!signedIn && <p role="status">برای ارسال درخواست وارد حساب شوید.</p>}
    <form onSubmit={submit} className="mt-8 rounded-3xl border border-white/15 bg-linear-to-br from-[#303033] to-[#202023] p-4 sm:mt-11 sm:p-9">
      <fieldset disabled={busy || !signedIn} className="min-w-0 space-y-6 sm:space-y-8">
        <legend className="mb-4 text-base font-bold sm:text-lg"><span className="flex items-center gap-2"><RequestIcon name="reel" />اطلاعات فیلم یا سریال</span></legend>
        <p className="text-sm leading-6 text-white/65">لطفاً اطلاعات مورد نظر خود را وارد کنید.</p>
        <label className="block space-y-3"><span className="flex items-center gap-2"><RequestIcon name="title" />نام فیلم یا سریال</span>
          <input name="title" required maxLength={250} placeholder="مثال: Dune" className={`${requestField} min-h-14 sm:min-h-17`} />
        </label>
        <label className="block space-y-3"><span className="flex items-center gap-2"><RequestIcon name="kind" />انتخاب نوع</span>
          <span className="relative block">
            <select name="kind" required className={`${requestField} min-h-14 appearance-none pe-12 enabled:cursor-pointer sm:min-h-17`}>
              <option value="movie">فیلم</option><option value="series">سریال</option>
            </select>
            <span className="pointer-events-none absolute inset-e-4 top-1/2 -translate-y-1/2 text-white/80"><RequestIcon name="chevron" /></span>
          </span>
        </label>
        <label className="block space-y-3"><span className="flex items-center gap-2"><RequestIcon name="year" />سال انتشار</span>
          <input type="number" name="year" min={1} max={9999} className={`${requestField} min-h-14 sm:min-h-17`} /></label>
        <label className="block space-y-3"><span className="flex items-center gap-2"><RequestIcon name="description" />توضیحات</span>
          <textarea name="description" rows={3} maxLength={2000} className={requestField} /></label>
        <button type="submit" className={panelButton}>{busy ? 'در حال ارسال…' : 'ارسال درخواست'}</button>
      </fieldset>
      {result && <p className="mt-4" role={result === 'error' ? 'alert' : 'status'}>{result === 'success' ? 'درخواست ثبت شد.' : 'ارسال درخواست انجام نشد.'}</p>}
    </form>
  </section>;
}
