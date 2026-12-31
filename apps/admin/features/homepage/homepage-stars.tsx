'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Icon } from '../../components/icon';
import { findHomepagePeople, saveHomepagePlacement } from './actions';
import { HomepageCheckbox, HomepageDeleteControl, useHomepageSelection } from './homepage-selection';

type Person = { id: string; name: string; image?: string };
type PeopleResults = NonNullable<Awaited<ReturnType<typeof findHomepagePeople>>>;
const primary = 'rounded-xl border-0 bg-[#702bc7] px-4 py-3 text-white hover:bg-[#8234df] disabled:opacity-50';
const control = 'rounded-lg border border-white/20 bg-transparent px-3 py-2 hover:bg-white/10 disabled:opacity-40';

function Portrait({ source, sizes }: { source?: string; sizes: string }) {
  const [failed, setFailed] = useState(false);
  return <div className="relative mx-auto grid aspect-square w-full max-w-32 place-items-center overflow-hidden rounded-full bg-[#2f2f31]">
    {source && !failed ? <Image src={source} alt="" fill sizes={sizes} unoptimized
      className="object-cover object-top" onError={() => setFailed(true)} />
      : <svg aria-hidden="true" viewBox="0 0 64 64" className="size-[68%] text-white/50" fill="currentColor">
        <circle cx="32" cy="20" r="13" /><path d="M7 56a25 21 0 0 1 50 0v1a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2Z" />
      </svg>}
  </div>;
}

export function HomepageStars({ initialIds, people }: { initialIds: string[]; people: Person[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchVersion = useRef(0);
  const selection = useHomepageSelection();
  const [baseline, setBaseline] = useState(initialIds);
  const [ids, setIds] = useState(initialIds);
  const [choices, setChoices] = useState<Person[]>([]);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PeopleResults | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [searching, search] = useTransition();
  const [saving, save] = useTransition();
  const selectedPeople = new Map([...choices, ...people].map(person => [person.id, person]));
  const changed = ids.join(',') !== baseline.join(',');
  const selectedStars = ids.filter(id => selection.ids.includes(id))
    .map(id => ({ id, title: selectedPeople.get(id)?.name ?? id }));

  async function removeStars(removed: string[]) {
    const next = baseline.filter(id => !removed.includes(id));
    if (next.length !== baseline.length) {
      const error = await saveHomepagePlacement('stars', next, baseline);
      if (error) return error;
      setBaseline(next);
      router.refresh();
    }
    setIds(current => current.filter(id => !removed.includes(id)));
    selection.clear(removed);
    setNotice(null);
    return null;
  }

  function runSearch() {
    const name = query.trim();
    if (!name || searching) return;
    const version = ++searchVersion.current;
    setSearchError(false);
    search(async () => {
      const data = await findHomepagePeople(name, 0);
      if (version !== searchVersion.current) return;
      setResults(data);
      setSearchError(!data);
    });
  }

  return <section aria-labelledby="homepage-stars-heading" className="grid gap-6 rounded-2xl bg-[#181818] p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="homepage-stars-heading">ستارگان</h2>
      <div className="flex flex-wrap items-center gap-2">
        <HomepageDeleteControl items={selectedStars} disabled={saving} addButton={trigger} onConfirm={removeStars} />
        <button ref={trigger} type="button" className={primary + ' inline-flex items-center gap-2'}
          disabled={saving || ids.length >= 24} aria-haspopup="dialog" onClick={() => {
            searchVersion.current++;
            setQuery('');
            setResults(null);
            setSearchError(false);
            dialog.current?.showModal();
          }}><Icon name="add" /><span>افزودن ستاره</span></button>
      </div>
    </header>
    {ids.length ? <ul className="m-0 grid list-none grid-cols-3 gap-4 p-0 sm:grid-cols-5 lg:grid-cols-7 xl:grid-cols-9">
      {ids.map(id => {
        const person = selectedPeople.get(id);
        const name = person?.name ?? id;
        return <li key={id} className="min-w-0 text-center">
          <Portrait key={person?.image} source={person?.image} sizes="(min-width: 1280px) 120px, (min-width: 640px) 20vw, 30vw" />
          <div className="mt-3 flex items-center justify-center gap-2 text-sm leading-relaxed wrap-anywhere">
            <HomepageCheckbox title={name} checked={selection.ids.includes(id)} disabled={saving}
              onChange={checked => selection.toggle(id, checked)} />
            <bdi className="min-w-0">{name}</bdi>
          </div>
        </li>;
      })}
    </ul> : <p className="text-sm text-white/65">ستاره‌ای انتخاب نشده است.</p>}
    {changed && <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className={control} disabled={saving}
        onClick={() => { setIds(baseline); selection.clear(selection.ids); setNotice(null); }}>انصراف</button>
      <button type="button" className={primary} disabled={saving} onClick={() => {
        setNotice(null);
        save(async () => {
          const error = await saveHomepagePlacement('stars', ids, baseline);
          setNotice({ error: Boolean(error), text: error ?? 'ستاره‌ها ذخیره شدند.' });
          if (!error) { setBaseline(ids); router.refresh(); }
        });
      }}>{saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}</button>
    </div>}
    {notice && <div role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-red-300' : 'text-green-300'}>{notice.text}</div>}
    <dialog ref={dialog} aria-label="انتخاب ستاره" onClose={() => trigger.current?.focus()}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-auto rounded-2xl border-0 bg-[#181818] p-5 text-white backdrop:bg-black/65">
      <header className="flex items-center justify-between gap-4"><h2>انتخاب ستاره</h2>
         <button type="button" aria-label="بستن"  onClick={() => dialog.current?.close()} className="grid size-9 shrink-0 place-items-center rounded-md border-0 bg-transparent hover:bg-white/10 disabled:opacity-40 text-3xl">×</button>
      </header>
      <form className="my-4 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); runSearch(); }}>
        <input type="search" aria-label="نام بازیگر یا کارگردان" placeholder="نام بازیگر/ کارگردان وارد کنید"
          className={control + ' min-w-0 grow'} value={query} maxLength={160} disabled={searching}
          onChange={event => { setQuery(event.target.value); setResults(null); setSearchError(false); }} />
        <button type="submit" className={primary}>جستجو</button>
      </form>
      {searching ? <div role="status">در حال دریافت…</div> : searchError ? <div role="alert">دریافت فهرست ممکن نشد.</div>
        : results && <>
          <ul className="m-0 grid list-none gap-2 p-0">
            {results.people.map(person => <li key={person.id}>
              <button type="button" className={control + ' flex w-full items-center gap-3 text-start'} disabled={ids.includes(person.id) || ids.length >= 24}
                onClick={() => {
                  setChoices(current => [...current.filter(item => item.id !== person.id), person]);
                  setIds(current => [...current, person.id]);
                  dialog.current?.close();
                }}>
                <span className="block w-10 shrink-0"><Portrait source={person.image} sizes="40px" /></span><bdi>{person.name}</bdi>
              </button>
            </li>)}
            {!results.people.length && <li>شخصی یافت نشد.</li>}
          </ul>
        </>}
    </dialog>
  </section>;
}
