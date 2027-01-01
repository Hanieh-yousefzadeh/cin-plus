import { useState, type ReactNode } from 'react';
import { localizedOptions, type ContentKind, type Option, type SeriesCounts } from './content-input';
import { ContentSelect, field, SelectionBadges } from './content-select';
import { SeriesAiringField, SeriesCountsFields } from './series-fields';

export { field } from './content-select';

export const panel = 'min-w-0 rounded-2xl bg-[#181818] p-4 sm:p-6 lg:p-10';
export const inset = 'min-w-0 rounded-2xl bg-[#151515] p-4 sm:p-6';
const row = 'grid min-w-0 content-start gap-3 sm:gap-5';

const paths = {
  plus: 'M12 4v16M4 12h16',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-11v6m0-10v.1',
  category: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM17.5 14v7M14 17.5h7',
  checklist: 'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 7h2v2H7zM7 15h2v2H7zM12 8h5m-5 8h5',
  people: 'M10 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7 0a3 3 0 1 0 0-6m-7 8c-4 0-7 2-7 6h14c0-4-3-6-7-6Zm7 0c3 0 5 2 5 6h-3',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2Zm2-2v4m10-4v4M3 10h18m-14 4h2m3 0h2m3 0h1m-11 3h2m3 0h2',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-15v5l4 3',
  toggle: 'M7 3h10a4 4 0 0 1 0 8H7a4 4 0 0 1 0-8Zm0 10h10a4 4 0 0 1 0 8H7a4 4 0 0 1 0-8Zm9-6h2m-12 10h2',
  close: 'm6 6 12 12M18 6 6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5',
  director: 'M3 9h18v11H3zM3 8l16-5 2 4M7 7 5 5m8 0-2-2m7 1-1-2',
  upload: 'M14 3H5v18h8m1-18 5 5h-5V3Zm4 10v8m-4-4h8',
  video: 'M4 5h13v14H4zM17 10l4-3v10l-4-3m-9-2h5m-2.5-2.5v5',
  play: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm4 4 6 4-6 4V8Z',
  photo: 'M15 4H4v16h15v-7m-1-10v8m-4-4h8M4 17l5-5 3 3 2-2M8 8h.1',
  edit: 'm14 6 4 4M4 20l1-5L17 3l4 4-12 12-5 1Zm8 1h9',
};

export function FormIcon({ name, className = 'size-5' }: { name: keyof typeof paths; className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" className={className + ' shrink-0'}><path d={paths[name]} /></svg>;
}

export function FormHeading({ icon, children }: { icon: keyof typeof paths; children: ReactNode }) {
  return <h2 className="flex items-center gap-3 text-lg! font-medium! sm:gap-4 sm:text-xl!">
    <FormIcon name={icon} className="size-6 text-[#6331e6]" />{children}
  </h2>;
}

function Label({ children, required }: { children: ReactNode; required?: boolean }) {
  return <span className="flex items-center gap-2">
    {required && <span className="size-2 shrink-0 rounded-full bg-[#872022]" aria-hidden="true" />}{children}
  </span>;
}

function MetadataSelection({ name, values }: { name: 'country' | 'language'; values: string[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const options = localizedOptions(values, name);
  const label = name === 'country' ? 'کشور' : 'زبان';
  return <div className={row}>
    <Label>{label}</Label>
    <ContentSelect label={label} placeholder={'انتخاب ' + label} options={options.filter(item => !selected.includes(item.id))}
      onChange={id => setSelected(previous => [...previous, id])} disabled={selected.length >= 32} />
    {selected.map(id => <input key={id} type="hidden" name={name} value={id} />)}
    <SelectionBadges items={options.filter(option => selected.includes(option.id))}
      onRemove={id => setSelected(previous => previous.filter(value => value !== id))} />
  </div>;
}

export function MainFields({ kind, genres, selected, onGenres, ageRatings, genresAvailable }: {
  kind: ContentKind; genres: Option[]; selected: string[]; onGenres: (ids: string[]) => void;
  ageRatings: string[]; genresAvailable: boolean;
}) {
  const name = kind === 'movie' ? 'فیلم' : 'سریال';
  const [ageRating, setAgeRating] = useState('');
  return <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-10">
    <section className={panel + ' grid content-start gap-8 lg:gap-10'}>
      <FormHeading icon="category">دسته‌بندی اصلی</FormHeading>
      <div className={row}><Label required>ژانر</Label>
        <ContentSelect label="ژانر" options={genres.filter(item => !selected.includes(item.id))} placeholder="انتخاب ژانر"
          onChange={id => onGenres([...selected, id])} disabled={!genresAvailable || selected.length >= 100} />
      </div>
      {!genresAvailable && <p role="alert" className="text-sm text-red-300">فهرست ژانرها در دسترس نیست.</p>}
      <div className={row}>
        <p>ژانرهای انتخابی</p>
        <SelectionBadges keepSpace items={genres.filter(item => selected.includes(item.id))}
          onRemove={id => onGenres(selected.filter(value => value !== id))} />
      </div>
      <div className="grid gap-2 rounded-xl bg-[#212121] p-4">
        <span className="flex items-center gap-2 text-sm text-white/75"><FormIcon name="people" />رده‌بندی سنی</span>
        <input type="hidden" name="ageRating" value={ageRating} />
        <ContentSelect label="رده‌بندی سنی" value={ageRating} onChange={setAgeRating} placeholder="انتخاب رده‌بندی سنی"
          options={[...(ageRating ? [{ id: '', label: 'انتخاب رده‌بندی سنی' }] : []), ...ageRatings.map(id => ({ id, label: id }))]} />
      </div>
    </section>
    <section className={panel + ' grid content-start gap-8 lg:gap-10'}>
      <FormHeading icon="info">اطلاعات اصلی</FormHeading>
      <div className="grid gap-5 sm:grid-cols-2 lg:gap-10">
        <label className={row}><Label required>{'عنوان اصلی ' + name}</Label>
          <input className={field} name="title" required maxLength={250} />
        </label>
        <label className={row} title={kind === 'movie' ? 'ثبت عنوان فارسی از این فرم در دسترس نیست.' : undefined}>
          <Label>عنوان فارسی</Label>
          {kind === 'series' ? <input className={field} name="titleFa" maxLength={250} /> : <input className={field} disabled />}
        </label>
      </div>
      <label className={row} title={kind === 'movie' ? 'کاتالوگ یک فیلد توضیحات دارد.' : undefined}><Label>خلاصه کوتاه</Label>
        {kind === 'series' ? <textarea className={field + ' min-h-24 resize-none py-3'} name="shortSynopsis" maxLength={600} />
          : <textarea className={field + ' min-h-24 resize-none py-3'} disabled />}
      </label>
      <label className={row}><Label>توضیحات کامل</Label>
        <textarea className={field + ' min-h-28 resize-none py-3'} name="synopsis" maxLength={1600} />
      </label>
    </section>
  </div>;
}

export function ExtraFields({ kind, countries, languages, dubbed, onDubbed, catalogAvailable, seriesCounts }: {
  kind: ContentKind; countries: string[]; languages: string[]; dubbed: boolean;
  onDubbed: (value: boolean) => void; catalogAvailable: boolean;
  seriesCounts: SeriesCounts;
}) {
  return <>
    <FormHeading icon="checklist">جزئیات تکمیلی</FormHeading>
    <div className="grid min-w-0 gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 lg:gap-y-10">
      <label className={row}><Label required>سال انتشار</Label>
        <span className="relative block"><FormIcon name="calendar" className="pointer-events-none absolute inset-s-4 top-1/2 size-5 -translate-y-1/2" />
          <input className={field + ' ps-12 text-left'} name="year" inputMode="numeric" maxLength={4} placeholder="۲۰۲۴" />
        </span>
      </label>
      <MetadataSelection name="country" values={countries} />
      <label className={row}><Label>امتیاز {kind === 'movie' ? 'فیلم' : 'سریال'}</Label><input className={field} name="score" inputMode="decimal" maxLength={8} /></label>
      {kind === 'series' && <SeriesCountsFields counts={seriesCounts} />}
      <label className={row}><Label><FormIcon name="clock" />{kind === 'series' ? 'مدت زمان هر قسمت' : 'مدت زمان'}</Label><input className={field} name="runtime" inputMode="numeric" maxLength={10} placeholder="دقیقه" /></label>
      {kind === 'series' && <SeriesAiringField />}
      <MetadataSelection name="language" values={languages} />
      <label className="flex cursor-pointer items-end gap-4 pb-2">
        <span className="self-end pb-2 text-sm">دوبله فارسی</span>
        <input type="checkbox" role="switch" checked={dubbed} onChange={event => onDubbed(event.target.checked)}
          className="relative m-0 h-11 w-20 cursor-pointer appearance-none rounded-full bg-[#212121] after:absolute after:inset-e-1.5 after:top-1/2 after:size-8 after:-translate-y-1/2 after:rounded-full after:bg-[#aaa] after:content-[''] checked:bg-[#702bc7] checked:after:inset-e-10 checked:after:bg-white" />
      </label>
    </div>
    {!catalogAvailable && <p className="text-sm text-white/65" role="status">گزینه‌های تکمیلی کاتالوگ در دسترس نیستند.</p>}
  </>;
}
