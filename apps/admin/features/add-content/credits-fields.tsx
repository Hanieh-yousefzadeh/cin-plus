import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { searchCatalog } from '../../../web/components/home-catalog-search';
import { Icon } from '../../components/icon';
import { personName, personNameKey, type CreditRole, type Person, type SelectedCredit } from './content-input';
import { field, FormHeading, FormIcon, inset } from './metadata-fields';

function Portrait({ person }: { person: Person }) {
  const [failed, setFailed] = useState(false);
  return <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-[#2b2b2e]">
    {person.image && !failed
      // eslint-disable-next-line @next/next/no-img-element -- Artwork is served by the existing admin image proxy.
      ? <img className="size-full object-cover" src={person.image} alt="" onError={() => setFailed(true)} />
      : <Icon name="user" />}
  </span>;
}

type SearchResult = { query: string; attempt: number } & ({ people: Person[] } | { error: true });

function creditKey(credit: SelectedCredit) {
  return 'person' in credit ? credit.person.id : 'manual:' + personNameKey(credit.name);
}

function creditName(credit: SelectedCredit) {
  return 'person' in credit ? credit.person.label : credit.name;
}

function PeopleField({ role, credits, onChange }: {
  role: CreditRole; credits: SelectedCredit[]; onChange: (credits: SelectedCredit[]) => void;
}) {
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SearchResult>();
  const heading = role === 'actor' ? 'بازیگران' : 'کارگردان';
  const position = role === 'actor' ? 'بازیگر' : 'کارگردان';
  const query = value.trim();
  const little = [...query].length < 2;
  const searchable = !little && query.split(/\s+/u).length <= 8;
  const showPanel = open && query.length > 0;
  const settled = result?.query === query && result.attempt === attempt ? result : undefined;
  const selected = credits.filter(credit => credit.role === role);
  const options = settled && 'people' in settled ? settled.people.filter(person =>
    !selected.some(credit => 'person' in credit && credit.person.id === person.id)) : [];

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchCatalog(query, controller.signal).then(({ people }) => {
        if (controller.signal.aborted) return;
        setResult({ query, attempt, people: people.map(person => ({
          id: person.id,
          label: person.displayName || person.fullName || [person.firstName, person.lastName].filter(Boolean).join(' '),
          image: person.imageKey ? '/api/catalog/search?' + new URLSearchParams({ portrait: person.id }) : undefined,
        })) });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ query, attempt, error: true });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, searchable, attempt]);

  function add(credit: SelectedCredit) {
    if (credits.length >= 200) {
      setManualError('حداکثر ۲۰۰ عامل قابل انتخاب است.');
      return false;
    }
    const name = personNameKey(creditName(credit));
    const matchingManual = selected.find(entry => 'name' in entry && personNameKey(entry.name) === name);
    if ('name' in credit && selected.some(entry => personNameKey(creditName(entry)) === name)) {
      setManualError('این نام قبلاً اضافه شده است.');
      return false;
    }
    onChange(matchingManual ? credits.map(entry => entry === matchingManual ? credit : entry) : [...credits, credit]);
    setManualError('');
    return true;
  }

  function addManual() {
    try {
      if (add({ name: personName(manual).fullName, role })) setManual('');
    } catch (error) {
      setManualError(error instanceof Error ? error.message : 'نام واردشده معتبر نیست.');
    }
  }

  function choose(person: Person) {
    if (add({ person, role })) {
      setValue('');
      setOpen(false);
      setActive(-1);
    }
  }

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (open) event.preventDefault();
      setOpen(false);
      setActive(-1);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length) {
      event.preventDefault();
      setOpen(true);
      setActive(index => event.key === 'ArrowDown'
        ? (index + 1) % options.length : (index <= 0 ? options.length - 1 : index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const person = showPanel ? options[active < 0 ? 0 : active] : undefined;
      if (person) choose(person);
    }
  }

  return <section className="grid min-w-0 gap-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <FormHeading icon={role === 'actor' ? 'people' : 'director'}>{heading}</FormHeading>
      <div className="grid w-full min-w-0 gap-3 sm:max-w-[35rem] sm:grid-cols-2">
        <div className="relative min-w-0">
          <input type="text" name={role === 'actor' ? 'newActor' : 'newDirector'} maxLength={240} value={manual}
            onChange={event => { setManual(event.target.value); setManualError(''); }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); addManual(); }
            }}
            aria-label={'نام ' + position + ' جدید'} placeholder={'نام ' + position + ' جدید'}
            className={field + ' min-h-12! pe-[4.5rem] text-sm!'} />
          <button type="button" disabled={!manual.trim()} onClick={addManual}
            className="absolute inset-e-2 top-1.5 min-h-9 rounded-lg border-0 bg-[#702bc7] px-2 text-xs enabled:cursor-pointer disabled:opacity-50">افزودن</button>
        </div>
        <div className="relative min-w-0" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setActive(-1); }
        }}>
          <input ref={searchInput} type="search" role="combobox" aria-autocomplete="list" aria-expanded={showPanel}
            aria-controls={showPanel ? searchId : undefined} aria-activedescendant={showPanel && options[active] ? searchId + '-' + active : undefined}
            aria-label={'جستجو در ' + heading} maxLength={80} value={value}
            onFocus={() => setOpen(true)} onKeyDown={keyboard}
            onChange={event => { setValue(event.target.value); setActive(-1); setOpen(true); }}
            placeholder={'جستجو در ' + heading + ' …'} className={field + ' min-h-12! pe-12 text-sm!'} />
          <FormIcon name="search" className="pointer-events-none absolute inset-e-4 top-1/2 size-5 -translate-y-1/2" />
          {showPanel && <div className="absolute inset-x-0 top-full z-10 mt-2 max-h-64 overflow-y-auto rounded-xl border border-white/10 bg-[#212121] p-1 shadow-lg">
            {little ? <p role="status" className="p-3 text-sm">برای جستجو حداقل دو حرف وارد کنید.</p>
              : !searchable ? <p role="status" className="p-3 text-sm">عبارت کوتاه‌تری وارد کنید.</p>
                : !settled ? <p role="status" className="p-3 text-sm">در حال جست‌وجو…</p>
                  : 'error' in settled ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                    <span>جست‌وجو انجام نشد.</span><button type="button" className="cursor-pointer border-0 bg-transparent"
                      onClick={() => { setAttempt(count => count + 1); searchInput.current?.focus(); }}>تلاش دوباره</button>
                  </div>
                    : options.length === 0 ? <p role="status" className="p-3 text-sm text-white/65">نتیجه‌ای یافت نشد.</p> : null}
            <ul id={searchId} role="listbox" aria-label="نتایج جست‌وجو" className="m-0 list-none p-0">
              {options.map((person, index) => <li key={person.id} id={searchId + '-' + index} role="option" aria-selected={active === index}>
                <button type="button" tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => choose(person)}
                  className={'flex w-full cursor-pointer items-center gap-3 rounded-lg border-0 px-3 py-2 text-start hover:bg-white/10 ' +
                    (active === index ? 'bg-white/10' : 'bg-transparent')}>
                  <Portrait person={person} /><bdi className="min-w-0 wrap-anywhere">{person.label}</bdi>
                </button>
              </li>)}
            </ul>
          </div>}
        </div>
      </div>
    </div>
    {manualError && <p role="alert" className="text-sm text-red-300">{manualError}</p>}
    {selected.length > 0 && <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:max-w-3xl">
      {selected.map(credit => <li key={creditKey(credit)} className="flex min-w-0 items-center gap-3 rounded-xl bg-[#212121] p-3" dir="ltr">
          <Portrait person={'person' in credit ? credit.person : { id: creditKey(credit), label: credit.name }} />
          <bdi className="flex-1 wrap-anywhere text-sm">{creditName(credit)}</bdi>
          <button type="button" aria-label={'حذف ' + creditName(credit)} onClick={() => onChange(credits.filter(entry => entry !== credit))}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent hover:bg-white/10">
            <FormIcon name="close" className="size-4" />
          </button>
        </li>)}
    </ul>}
  </section>;
}

export function CreditsFields({ credits, onChange }: {
  credits: SelectedCredit[]; onChange: (credits: SelectedCredit[]) => void;
}) {
  return <div className={inset + ' grid gap-9 sm:gap-12'}>
    <PeopleField role="actor" credits={credits} onChange={onChange} />
    <PeopleField role="director" credits={credits} onChange={onChange} />
  </div>;
}
