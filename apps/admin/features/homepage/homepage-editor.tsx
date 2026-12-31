'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useImperativeHandle, useRef, useState, useTransition, type ReactNode, type Ref } from 'react';
import { Icon } from '../../components/icon';
import { findHomepageTitles, loadHomepageTitleDetails, saveHomepagePlacement } from './actions';
import { HomepageCheckbox, HomepageDeleteControl, useHomepageSelection } from './homepage-selection';
import sliderDialog from './homepage-slider-dialog.module.css';

type Card = { id: string; title: string; kind: 'movie' | 'series' | 'episode'; image?: string; backdrop?: string };
type Results = NonNullable<Awaited<ReturnType<typeof findHomepageTitles>>>;
type Candidate = Results['items'][number];
export type HomepagePickerHandle = { open: () => void };
const labels = { movie: 'فیلم', series: 'سریال', episode: 'قسمت' };
const primary = 'rounded-xl border-0 bg-[#702bc7] px-4 py-3 text-white hover:bg-[#8234df] disabled:opacity-50';
const control = 'rounded-lg border border-white/20 bg-transparent px-3 py-2 hover:bg-white/10 disabled:opacity-40';
const number = new Intl.NumberFormat('fa-IR');
const iconButton = 'grid size-9 shrink-0 place-items-center rounded-md border-0 bg-transparent hover:bg-white/10 disabled:opacity-40';
const spiderManBrandNewDayId = '554da891-7a79-484d-9c1a-40903063a483';

function ActionIcon({ remove = false }: { remove?: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={remove ? 'M3 6h18M9 6V3h6v3m4 0-1 14H6L5 6m5 4v6m4-6v6' : 'm4 16 11-11a2 2 0 0 1 3 3L7 19H4z M11 19h9'} />
  </svg>;
}

function BannerArtwork({ item }: { item: Card }) {
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const backdrop = !backdropFailed && item.backdrop;
  const source = backdrop || (!posterFailed && item.image);
  return source ? <Image key={source} src={source} alt={item.title} fill unoptimized
    sizes="(max-width: 880px) 100vw, 880px"
    className={!backdrop && item.id === spiderManBrandNewDayId ? 'object-cover object-top' : 'object-cover'}
    onError={() => backdrop ? setBackdropFailed(true) : setPosterFailed(true)} />
    : <span className="px-16 text-center"><bdi>{item.title}</bdi></span>;
}

export function HomepageTitlePicker({ ref, selectedIds, onSelect, children, sliderSlot }: {
  ref: Ref<HomepagePickerHandle>; selectedIds: readonly string[]; onSelect: (item: Candidate) => void; children?: ReactNode;
  sliderSlot?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const isSlider = sliderSlot !== undefined;
  const [searching, search] = useTransition();
  const [kind, setKind] = useState<'' | 'movies' | 'series'>('');
  const searchVersion = useRef(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [choice, setChoice] = useState<Candidate>();
  const [details, setDetails] = useState<Awaited<ReturnType<typeof loadHomepageTitleDetails>>>();
  const [detailPending, loadDetails] = useTransition();

  function runSearch(page = 1, contentType = kind) {
    if (!contentType || (!isSlider && searching)) return;
    const version = isSlider ? undefined : ++searchVersion.current;
    setSearchError(false);
    search(async () => {
      const data = await findHomepageTitles(contentType, query, page, !isSlider);
      if (version !== undefined && version !== searchVersion.current) return;
      setResults(data);
      setSearchError(!data);
    });
  }

  useImperativeHandle(ref, () => ({ open() {
    if (isSlider) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setChoice(undefined);
      setDetails(undefined);
    }
    searchVersion.current++;
    setKind('');
    setQuery('');
    setResults(null);
    setSearchError(false);
    dialog.current?.showModal();
  } }));

  return <dialog ref={dialog} aria-label={isSlider ? 'افزودن محتوا بنر اصلی' : 'انتخاب محتوا'}
    onClose={isSlider ? () => opener.current?.focus() : undefined}
    className={isSlider ? sliderDialog.dialog : 'm-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-auto rounded-2xl border-0 bg-[#181818] p-5 text-white backdrop:bg-black/65'}>
    <div className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className={isSlider ? 'flex items-center gap-3 text-base' : undefined}>{isSlider ? <><ActionIcon />افزودن محتوا بنر اصلی</> : 'انتخاب محتوا'}</h2>
      </div>
      <button type="button" aria-label="بستن"  onClick={() => dialog.current?.close()} className="grid size-9 shrink-0 place-items-center rounded-md border-0 bg-transparent hover:bg-white/10 disabled:opacity-40 text-3xl">×</button>

    </div>
    {children}
    <form className={(isSlider ? 'my-3 items-end' : 'my-4') + ' flex flex-wrap gap-2'} onSubmit={event => { event.preventDefault(); runSearch(); }}>
      <label className={isSlider ? 'grid w-28 shrink-0 gap-1 text-xs' : 'contents'}>
        <select aria-label={isSlider ? 'فیلم / سریال' : 'نوع محتوا'}
          className={control + (isSlider ? ' box-border h-11 w-full ' : ' ') + sliderDialog.select} value={kind} disabled={searching}
          onChange={event => {
            const nextKind = event.currentTarget.value === 'series' ? 'series' : 'movies';
            setKind(nextKind);
            setResults(null);
            if (isSlider) runSearch(1, nextKind);
            else setSearchError(false);
          }}>
          <option value="" disabled hidden>فیلم / سریال</option>
          <option value="movies">فیلم</option><option value="series">سریال</option>
        </select>
      </label>
      <label className={isSlider ? 'grid min-w-40 grow gap-1 text-xs' : 'contents'}>
        <input ref={isSlider ? searchInput : undefined} type={isSlider ? 'search' : undefined} aria-label={isSlider ? 'جست‌وجوی نام فیلم / سریال' : 'نام محتوا'} maxLength={250}
          placeholder={isSlider ? 'نام فیلم / سریال وارد کنید' : 'نام فیلم / سریال انتخاب کنید'}
          className={control + (isSlider ? ' box-border h-11 min-w-0 w-full' : ' min-w-0 grow')} value={query} disabled={searching}
          onChange={event => { setQuery(event.target.value); setResults(null); if (!isSlider) setSearchError(false); }} />
      </label>
      <button type="submit" className="rounded-xl border-0 bg-[#702bc7] px-4 py-2 text-white hover:bg-[#8234df] disabled:opacity-50"
        disabled={!isSlider && (searching || !kind)}>جستجو</button>
    </form>
    {searching ? <div role="status">در حال دریافت…</div> : searchError ? <div role="alert">دریافت فهرست ممکن نشد.</div>
      : results && <>
        <ul aria-label={isSlider ? 'نتایج جست‌وجو' : undefined}
          className={'m-0 grid list-none gap-2 p-0' + (isSlider ? ' max-h-36 overflow-y-auto pe-1' : '')}>
          {results.items.map(item => <li key={item.id}>
            <button type="button" disabled={selectedIds.includes(item.id) || (isSlider && detailPending)}
              className={control + ' w-full text-start' + (isSlider ? ' enabled:cursor-pointer' : '')} onClick={() => {
              if (isSlider) {
                setChoice(item);
                setDetails(undefined);
                setResults(null);
                searchInput.current?.focus();
                loadDetails(async () => setDetails(await loadHomepageTitleDetails(item.id)));
                return;
              }
              onSelect(item);
              dialog.current?.close();
            }}><bdi>{item.title}</bdi></button>
          </li>)}
          {!results.items.length && <li>محتوایی یافت نشد.</li>}
        </ul>
        {isSlider && results.pageCount > 1 && <p className="mt-2 text-xs text-white/65">برای یافتن عنوان‌های بیشتر، نام محتوا را جستجو کنید.</p>}

      </>}
    {isSlider && <div className="mt-2 grid gap-2">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:items-start">
        <div className="grid min-w-0 gap-2">
          <div className={sliderDialog.preview}>
            {choice && <BannerArtwork key={choice.id} item={{ ...choice, image: choice.hasPoster ? '/api/admin/catalog/poster/' + choice.id : undefined }} />}
          </div>
          <div className="flex items-center justify-between gap-3">
            <button type="button"  className={control + ' inline-flex min-h-11 items-center gap-2'}
              onClick={() => { searchInput.current?.focus(); if (!searching) runSearch(); }}><ActionIcon />انتخاب تصویر</button>
               {isSlider && <span className="text-xs text-white/65">تصویر شماره {number.format(sliderSlot)}</span>}
            <button type="button" aria-label="پاک کردن انتخاب"
              className={iconButton} onClick={() => { setChoice(undefined); setDetails(undefined); }}><ActionIcon remove /></button>
          </div>
        </div>
        <dl className="grid gap-3 text-sm">
          <div className="grid gap-1"><dt className="text-white/60">عنوان</dt><dd className={sliderDialog.field}><bdi>{choice?.title}</bdi></dd></div>
          <div className="grid gap-1"><dt className="text-white/60">امتیاز</dt><dd className={sliderDialog.field}>{choice && details?.rating}</dd></div>
        </dl>
      </div>

      {detailPending && <p role="status" className="text-xs text-white/60">در حال دریافت اطلاعات محتوا…</p>}
      {choice && details === null && <p role="alert" className="text-xs text-red-300">توضیحات و امتیاز دریافت نشد.</p>}
      <button type="button"  className="flex min-h-12 cursor-pointer items-center justify-center gap-5 rounded-xl border-0 bg-[#5830e5] px-4 text-sm text-white hover:bg-[#6a41ec] disabled:opacity-50"
        onClick={() => { if (choice) { onSelect(choice); dialog.current?.close(); } }}><Icon name="add" /> افزودن محتوا</button>
    </div>}
  </dialog>;
}

export function HomepageEditor({ section, initialIds, cards, previewReady }: {
  section: 'slider' | 'recommendations'; initialIds: string[]; cards: Card[]; previewReady: boolean;
}) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(initialIds);
  const [ids, setIds] = useState(initialIds);
  const [choices, setChoices] = useState<Card[]>([]);
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [saving, save] = useTransition();
  const [replacement, setReplacement] = useState<string | null>(null);
  const picker = useRef<HomepagePickerHandle>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const selection = useHomepageSelection();
  const cardById = new Map([...choices, ...cards].map(card => [card.id, card]));
  const visible = new Set(cards.map(card => card.id));
  const position = Math.min(active, Math.max(0, ids.length - 1));
  const selected = cardById.get(ids[position]);
  const editingIndex = replacement === null ? -1 : ids.indexOf(replacement);
  const changed = ids.join(',') !== baseline.join(',');
  const title = section === 'slider' ? 'بنر اصلی' : 'فیلم و سریال پیشنهادی';

  function openPicker(id: string | null) {
    setReplacement(id);
    picker.current?.open();
  }

  function selectTitle(item: Candidate) {
    setChoices(previous => [...previous.filter(card => card.id !== item.id), {
      id: item.id, title: item.title, kind: item.kind, backdrop: item.backdrop,
      image: item.hasPoster ? '/api/admin/catalog/poster/' + item.id : undefined,
    }]);
    setIds(current => replacement ? current.map(id => id === replacement ? item.id : id) : [...current, item.id]);
    if (replacement) selection.clear([replacement]);
  }

  function move(index: number, offset: number) {
    const next = [...ids];
    const moved = next.splice(index, 1)[0];
    next.splice(index + offset, 0, moved);
    setIds(next);
  }

  async function removeRecommendations(removed: string[]) {
    const next = baseline.filter(id => !removed.includes(id));
    if (next.length !== baseline.length) {
      const error = await saveHomepagePlacement('recommendations', next, baseline);
      if (error) return error;
      setBaseline(next);
      router.refresh();
    }
    setIds(current => current.filter(id => !removed.includes(id)));
    selection.clear(removed);
    setNotice(null);
    return null;
  }

  const selectedRecommendations = ids.filter(id => selection.ids.includes(id))
    .map(id => ({ id, title: cardById.get(id)?.title ?? id }));
  const add = <button ref={addButton} type="button" className={primary + ' inline-flex items-center gap-2'} disabled={saving || ids.length >= 24} onClick={() => openPicker(null)}>
    <Icon name="add" /><span>افزودن محتوا</span>
  </button>;

  return <section aria-label={title} className="grid gap-6 rounded-2xl bg-[#181818] p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2">{section === 'slider'
        ? <><Icon name="poster" /><span>{title}</span></>
        : <><Icon name="play" />{title}</>}</h2>
      {section === 'recommendations' && <div className="flex flex-wrap items-center gap-2">
        <HomepageDeleteControl items={selectedRecommendations} disabled={saving} addButton={addButton} onConfirm={removeRecommendations} />
        {add}
      </div>}
    </header>
    {section === 'slider' && ids.length > 0 && <div className="mx-auto grid w-full max-w-220 gap-6 sm:gap-9">
      <div className="relative">
        <div className="relative grid aspect-880/362 place-items-center overflow-hidden rounded-2xl bg-[#212121]">
          {selected ? <BannerArtwork key={selected.id} item={selected} /> : <bdi className="px-14 text-center">{ids[position]}</bdi>}
        </div>
        {ids.length > 1 && <>
          <button type="button" aria-label="بنر قبلی" className="absolute inset-s-1 top-[54%] grid size-7.5 -translate-y-1/2 rotate-180 place-items-center rounded-full border-0 bg-[#3a3a3a] sm:translate-x-1/2 [&_svg]:size-4"
            onClick={() => setActive((position + ids.length - 1) % ids.length)}><Icon name="chevron" /></button>
          <button type="button" aria-label="بنر بعدی" className="absolute inset-e-1 top-[54%] grid size-7.5 -translate-y-1/2 place-items-center rounded-full border-0 bg-[#3a3a3a] sm:-translate-x-1/2 [&_svg]:size-4"
            onClick={() => setActive((position + 1) % ids.length)}><Icon name="chevron" /></button>
        </>}
      </div>
      {ids.length > 1 && <div className="flex flex-wrap justify-center gap-x-0.5 gap-y-1">
        {ids.map((id, index) => <button key={id} type="button" aria-label={'بنر ' + number.format(index + 1)}
          aria-pressed={index === position} className="grid size-5 place-items-center rounded-full border-0 bg-transparent"
          onClick={() => setActive(index)}><span className={'size-2.5 rounded-full ' + (index === position ? 'bg-[#d9d9d9]' : 'bg-[#464646]')} /></button>)}
      </div>}
    </div>}
    {(section === 'slider' || changed) && <div className="flex flex-wrap justify-end gap-2">
      {section === 'slider' && add}
      {changed && <button type="button" className={control} disabled={saving} onClick={() => {
        setIds(baseline);
        selection.clear(selection.ids);
        setNotice(null);
      }}>انصراف</button>}
      {changed && <button type="button" className={primary} disabled={saving} onClick={() => {
        setNotice(null);
        save(async () => {
          const error = await saveHomepagePlacement(section, ids, baseline);
          setNotice({ error: Boolean(error), text: error ?? 'تغییرات ذخیره شد.' });
          if (!error) {
            setBaseline(ids);
            router.refresh();
          }
        });
      }}>{saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}</button>}
    </div>}
    {notice && (section === 'slider' && !notice.error
      ? <div role="status" className="fixed inset-e-4 bottom-4 z-30 flex items-center gap-3 rounded-2xl bg-[#181818] px-6 py-5 text-white shadow-lg">
        <span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-[#5830e5] text-[#181818]">✓</span>
        تغییرات اعمال شد.
        <button type="button" aria-label="بستن پیام" className={iconButton} onClick={() => setNotice(null)}>×</button>
      </div>
      : <div role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-red-300' : 'text-green-300'}>{notice.text}</div>)}
    {ids.length > 0 ? section === 'slider' ? <div className="overflow-x-auto rounded-xl" tabIndex={0} role="region" aria-label={title}>
      <table className="w-full min-w-160 border-collapse text-start text-sm">
        <thead className="bg-[#212121]"><tr>
          {['تصویر', 'عنوان', 'نوع', 'وضعیت', 'عملیات'].map(label =>
            <th key={label} scope="col" className={'border-b border-white/30 px-3 py-4 font-medium ' + (label === 'عملیات' ? 'text-center' : 'text-start')}>{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-white/15 bg-[#1c1c1c]">
          {ids.map(id => {
            const row = cardById.get(id);
            return <tr key={id}>
              <td className="px-3 py-2"><div className="relative size-14 overflow-hidden rounded-md bg-[#202229]">
                {row?.image && <Image src={row.image} alt="" fill unoptimized sizes="56px" className="object-cover" />}
              </div></td>
              <td className="px-3 py-2"><bdi>{row?.title ?? id}</bdi></td>
              <td className="pl-20 py-2">{row ? labels[row.kind] : '—'}</td>
              <td className="px-3 py-2">{!baseline.includes(id) ? 'در انتظار ذخیره'
                : !previewReady ? 'نامشخص' : visible.has(id) ? 'نمایش داده می‌شود' : 'نمایش داده نمی‌شود'}</td>
              <td className="px-3 py-2"><div className="flex items-center justify-center gap-2">
                <button type="button" className={iconButton} disabled={saving} aria-label={'ویرایش ' + (row?.title ?? id)}
                  onClick={() => openPicker(id)}><ActionIcon /></button>
                <button type="button" className={iconButton} disabled={saving} aria-label={'حذف از صفحه: ' + (row?.title ?? id)}
                  onClick={() => setIds(current => current.filter(value => value !== id))}><ActionIcon remove /></button>
              </div></td>
            </tr>;
          })}
        </tbody>
      </table>
    </div> : <ul aria-label="فهرست فیلم و سریال پیشنهادی" className="m-0 grid min-w-0 list-none grid-cols-6 gap-x-2 gap-y-4 p-0 sm:gap-x-7 sm:gap-y-4">
      {ids.map(id => {
        const row = cardById.get(id);
        const name = row?.title ?? id;
        return <li key={id} className="flex min-w-0 flex-col gap-1.5">
          <div className="relative aspect-2/3 w-full overflow-hidden rounded-xl bg-[#202229]">
            {row?.image && <Image src={row.image} alt="" fill unoptimized sizes="16vw" className="object-contain" />}
          </div>
          <div className="flex min-w-0 flex-col items-center gap-1 lg:flex-row lg:justify-center lg:gap-2">
            <HomepageCheckbox title={name} checked={selection.ids.includes(id)} disabled={saving}
              onChange={checked => selection.toggle(id, checked)} />
            <button type="button" disabled={saving} className="line-clamp-2 min-w-0 max-w-full wrap-anywhere border-0 bg-transparent p-0 text-center text-xs sm:text-sm lg:text-start"
              aria-label={'ویرایش ' + name} onClick={() => openPicker(id)}><bdi>{name}</bdi></button>
          </div>
        </li>;
      })}
    </ul> : <p className="text-sm text-white/65">محتوایی انتخاب نشده است.</p>}
    <HomepageTitlePicker ref={picker} selectedIds={ids} onSelect={selectTitle}
      sliderSlot={section === 'slider' ? (editingIndex < 0 ? ids.length : editingIndex) + 1 : undefined}>
      {editingIndex >= 0 && <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className={control} disabled={editingIndex === 0} onClick={() => move(editingIndex, -1)}>انتقال به بالا</button>
        <button type="button" className={control} disabled={editingIndex === ids.length - 1} onClick={() => move(editingIndex, 1)}>انتقال به پایین</button>
      </div>}
    </HomepageTitlePicker>
  </section>;
}
