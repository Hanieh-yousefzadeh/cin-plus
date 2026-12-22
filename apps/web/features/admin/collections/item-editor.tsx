'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { adminRequest, AdminRequestError, loadTitle, type Title, type TitleKind } from './api';

const button = 'cursor-pointer rounded-lg border border-[#7754ac] px-3 py-2 hover:bg-[#7754ac]/30 disabled:cursor-default disabled:opacity-50';
const field = 'min-w-0 rounded-lg border border-white/25 bg-[#191a25] px-3 py-2';
const limit = 18;

function caption(item: Title) {
  const kind = item.kind === 'movie' ? 'فیلم' : 'سریال';
  const access = item.access === 'free' ? 'رایگان' : item.access === 'subscription' ? 'اشتراکی' : '';
  return [kind, item.year, access].filter(Boolean).join(' · ');
}

export function ItemEditor({ itemIds, disabled, onSave, onUnauthorized }: {
  itemIds: string[];
  disabled: boolean;
  onSave: (ids: string[]) => void;
  onUnauthorized: () => void;
}) {
  const [ids, setIds] = useState(itemIds);
  const [details, setDetails] = useState<Map<string, Title>>(new Map());
  const [hydrating, setHydrating] = useState(itemIds.length > 0);
  const [hydrationError, setHydrationError] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [result, setResult] = useState<{ q: string; type: TitleKind; offset: number; items: Title[] } | null>(null);
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function hydrate() {
      const loaded = new Map<string, Title>();
      let failed = false;
      for (let start = 0; start < itemIds.length; start += 8) {
        const batch = await Promise.allSettled(itemIds.slice(start, start + 8).map(id => loadTitle(id, controller.signal)));
        if (controller.signal.aborted) return;
        for (const item of batch) {
          if (item.status === 'fulfilled') loaded.set(item.value.id, item.value);
          else if (item.reason instanceof AdminRequestError && item.reason.status === 401) {
            onUnauthorized();
            return;
          } else failed = true;
        }
      }
      if (!controller.signal.aborted) {
        setDetails(current => new Map([...loaded, ...current]));
        setHydrationError(failed);
        setHydrating(false);
      }
    }
    void Promise.resolve().then(hydrate);
    return () => { controller.abort(); request.current?.abort(); };
  }, [itemIds, onUnauthorized]);

  async function search(q: string, type: TitleKind, offset = 0) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearching(true);
    setSearchError(false);
    try {
      const params = new URLSearchParams({ q, type, offset: String(offset) });
      const data = await adminRequest<{ items: Title[] }>('/search?' + params, { signal: controller.signal });
      if (!controller.signal.aborted) setResult({ q, type, offset, items: data.items.filter(item => item.kind === type) });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AdminRequestError && error.status === 401) onUnauthorized();
      else setSearchError(true);
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void search(String(form.get('q') ?? '').trim(), form.get('type') === 'series' ? 'series' : 'movie');
  }

  function move(index: number, step: -1 | 1) {
    const changed = ids.slice();
    const next = index + step;
    if (next < 0 || next >= changed.length) return;
    [changed[index], changed[next]] = [changed[next], changed[index]];
    setIds(changed);
    setStatus(`اثر به جایگاه ${next + 1} منتقل شد.`);
  }

  function add(item: Title) {
    if (ids.includes(item.id) || ids.length >= 500) return;
    setDetails(current => new Map(current).set(item.id, item));
    setIds(current => current.includes(item.id) || current.length >= 500 ? current : [...current, item.id]);
    setStatus(`${item.title} اضافه شد.`);
  }

  const changed = ids.length !== itemIds.length || ids.some((id, index) => id !== itemIds[index]);
  return <div className="mt-8 border-t border-white/15 pt-5">
    <h3 className="mb-3 font-bold">آثار مجموعه</h3>
    <p className="sr-only" role="status">{status}</p>
    {hydrating && <p role="status">در حال دریافت مشخصات آثار…</p>}
    {hydrationError && <p role="alert">مشخصات بعضی آثار در دسترس نیست. شناسهٔ آنها حفظ شده است.</p>}
    {!ids.length ? <p>هنوز اثری به مجموعه اضافه نشده است.</p> : <ol className="grid gap-2">
      {ids.map((id, index) => {
        const item = details.get(id);
        const name = item?.title ?? id;
        return <li key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/15 p-3">
          <div className="min-w-0 wrap-anywhere"><span>{index + 1}. </span><bdi>{name}</bdi>
            {item && <p className="text-sm text-neutral-300">{caption(item)}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} aria-label={`انتقال ${name} به بالا`}
              disabled={disabled || index === 0} onClick={() => move(index, -1)}>بالا</button>
            <button type="button" className={button} aria-label={`انتقال ${name} به پایین`}
              disabled={disabled || index === ids.length - 1} onClick={() => move(index, 1)}>پایین</button>
            <button type="button" className={button} aria-label={`حذف ${name}`} disabled={disabled} onClick={() => {
              setIds(ids.filter(value => value !== id));
              setStatus(`${name} حذف شد.`);
            }}>حذف</button>
          </div>
        </li>;
      })}
    </ol>}
    <button type="button" className={button + ' mt-4'} disabled={disabled || !changed}
      onClick={() => onSave(ids)}>ذخیرهٔ آثار و ترتیب</button>

    <form className="mt-6 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end" onSubmit={submit}>
      <label className="grid gap-1">عنوان اثر<input className={field} name="q" maxLength={160} /></label>
      <label className="grid gap-1">نوع اثر<select className={field + ' cursor-pointer'} name="type">
        <option value="movie">فیلم</option><option value="series">سریال</option>
      </select></label>
      <button className={button} disabled={disabled || searching}>جست‌وجوی آثار منتشرشده</button>
    </form>
    {searching && <p className="mt-3" role="status">در حال جست‌وجو…</p>}
    {searchError && <p className="mt-3" role="alert">جست‌وجو انجام نشد. دوباره تلاش کنید.</p>}
    {result && <>
      {!result.items.length ? <p className="mt-3" role="status">اثری پیدا نشد.</p> : <ul className="mt-3 grid gap-2">
        {result.items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/15 p-3">
          <div className="min-w-0 wrap-anywhere"><bdi>{item.title}</bdi><p className="text-sm text-neutral-300">{caption(item)}</p></div>
          <button type="button" className={button} disabled={disabled || ids.includes(item.id) || ids.length >= 500}
            aria-label={`افزودن ${item.title}`} onClick={() => add(item)}>{ids.includes(item.id) ? 'افزوده شد' : 'افزودن'}</button>
        </li>)}
      </ul>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={button} disabled={disabled || searching || result.offset === 0}
          onClick={() => void search(result.q, result.type, result.offset - limit)}>نتایج قبلی</button>
        <button type="button" className={button} disabled={disabled || searching || result.items.length < limit}
          onClick={() => void search(result.q, result.type, result.offset + limit)}>نتایج بعدی</button>
      </div>
    </>}
  </div>;
}
