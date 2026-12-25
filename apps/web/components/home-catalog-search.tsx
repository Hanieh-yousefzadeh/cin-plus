'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { titleDetailsHref } from '../features/catalog/movie-link';
import { Artwork } from '../features/homepage/artwork';
import { HomeIcon } from './home-icon';

type Result = {
  id: string; kind: 'movie' | 'series'; title: string; imageKey: string | null; path: string;
  year: number | null; imdbScore: number | null;
};
type SearchState = { query: string; attempt: number; items: Result[] } | { query: string; attempt: number; error: true };

export async function searchCatalog(query: string, signal: AbortSignal): Promise<Result[]> {
  const response = await fetch('/api/catalog/search?' + new URLSearchParams({ q: query }), { signal });
  if (!response.ok) throw new Error('Search unavailable');
  const data = await response.json() as { items: Result[] };
  if (!Array.isArray(data.items)) throw new Error('Invalid search response');
  return data.items.filter(item => (item.kind === 'movie' || item.kind === 'series') && titleDetailsHref(item.path));
}

export function HomeCatalogSearch() {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SearchState>();
  const query = value.trim();
  const searchable = [...query].length >= 2 && query.split(/\s+/u).length <= 8;
  const settled = state?.query === query && state.attempt === attempt ? state : undefined;
  const items = settled && 'items' in settled ? settled.items : [];
  const showPanel = open && [...query].length >= 2;
  const selected = showPanel && active >= 0 ? items[active] : undefined;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchCatalog(query, controller.signal).then(items => {
        if (!controller.signal.aborted) setState({ query, attempt, items });
      }).catch(() => {
        if (!controller.signal.aborted) setState({ query, attempt, error: true });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, searchable, attempt]);

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && items.length) {
      event.preventDefault();
      setOpen(true);
      setActive(index => event.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1));
    } else if (event.key === 'Enter' && (selected || (open && items[0]))) {
      const result = selected ?? items[0];
      const href = titleDetailsHref(result.path);
      if (href) { setOpen(false); router.push(href); }
    }
  }

  return <div dir="rtl" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setActive(-1); }
  }} className="relative col-span-2 row-start-3 flex h-12 min-w-0 items-center gap-4 rounded-[13px] border-b border-[#5915ba] bg-(--header-control-bg) [&>svg]:bg-(--header-control-bg) px-4 shadow-[inset_0_0_4px_1px_#e4e4e499] max-sm:-ms-1 max-sm:col-span-1 max-sm:col-start-2 max-sm:row-start-1 max-sm:h-11 max-sm:gap-2 max-sm:px-2 lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:border-0 lg:bg-[url('/header/search-surface.svg')] lg:bg-no-repeat lg:shadow-none">
    <button type="button" aria-label="باز کردن جست‌وجو" onClick={() => { setOpen(true); input.current?.focus(); }}
      className="grid size-6 shrink-0 cursor-pointer place-items-center focus-visible:outline-none!">
      <HomeIcon name="search" />
    </button>
    <input ref={input} type="search" role="combobox" aria-autocomplete="list" aria-expanded={showPanel}
      aria-controls={showPanel ? id : undefined} aria-activedescendant={selected ? id + '-' + active : undefined}
      aria-label="جست‌وجو" placeholder="نام فیلم، سریال ، بازیگر یا کارگردان ..." maxLength={80}
      style={{ outline: 'none', boxShadow: 'none' }}
      value={value} onFocus={() => setOpen(true)} onKeyDown={keyboard}
      onChange={event => { setValue(event.target.value); setActive(-1); setOpen(true); }}
      className="min-w-0 flex-1 appearance-none border-0 bg-(--header-control-bg) p-0 text-start text-[12px] leading-5.25 placeholder:text-[#b1b1b1] placeholder:opacity-100 focus:border-0 lg:max-w-47 [&::-webkit-search-cancel-button]:hidden" />
    {value && <button type="button" aria-label="پاک کردن جست‌وجو" className="ms-auto grid size-6 shrink-0 -translate-x-1 cursor-pointer place-items-center rounded-lg text-lg text-white focus-visible:outline-white/60"
      onClick={() => { setValue(''); setActive(-1); input.current?.focus(); }}>×</button>}
    {showPanel && <div dir="rtl" className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-white/10 bg-[#131315] text-sm text-white">
      <div className="max-h-[min(65svh,25rem)] overflow-x-hidden overflow-y-auto px-2 [scrollbar-color:#353944_#131315]">
        {!searchable ? <p role="status" className="p-2">عبارت کوتاه‌تری وارد کنید.</p>
          : !settled ? <p role="status" className="p-2">در حال جست‌وجو…</p>
          : 'error' in settled ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-2">
            <span>جست‌وجو انجام نشد.</span><button type="button" className="cursor-pointer underline focus-visible:outline-[#a879ee]"
              onClick={() => { setAttempt(count => count + 1); input.current?.focus(); }}>تلاش دوباره</button></div>
          : items.length === 0 ? <p role="status" className="p-2">محتوایی یافت نشد</p> : null}
        <ul role="listbox" id={id} aria-label="نتایج جست‌وجو" className="divide-y divide-white/8">
          {items.map((item, index) => <li key={item.id} id={id + '-' + index} role="option" aria-selected={active === index}>
            <Link href={titleDetailsHref(item.path)!} onClick={() => setOpen(false)}
              className={'flex min-w-0 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/10 focus-visible:outline-white/60 sm:gap-5 sm:px-4 sm:py-3' + (active === index ? ' bg-white/10' : '')}>
              <span className="relative aspect-4/5 w-14 shrink-0 overflow-hidden rounded-[10px] sm:aspect-23/28 sm:w-20.5"><Artwork src={item.imageKey ? '/assets/items/' + item.id : undefined} sizes="(min-width: 640px) 82px, 56px" /></span>
              <span className="flex min-w-0 flex-col gap-1.5 sm:gap-3">
                <bdi className="line-clamp-2 text-right wrap-anywhere text-base font-medium">{item.title}</bdi>
                <span className="text-xs text-white/75 sm:text-sm">{item.kind === 'movie' ? 'فیلم' : 'سریال'}
                  {item.year != null && <> – <bdi>{item.year}</bdi></>}
                </span>
                {item.imdbScore != null && <span className="flex items-center gap-2 text-xs">
                  <bdi className="rounded bg-[#e7c322] px-2 py-1 font-bold text-black">IMDb</bdi><bdi>{item.imdbScore}/10</bdi>
                </span>}
              </span>
            </Link>
          </li>)}
        </ul>
      </div>
    </div>}
  </div>;
}
