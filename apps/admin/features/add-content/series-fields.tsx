import { useState } from 'react';
import type { SeriesCounts } from './content-input';
import { ContentSelect, field } from './content-select';

const statusOptions = [
  { id: '', label: 'تعیین نشده' },
  { id: 'airing', label: 'در حال پخش' },
  { id: 'ended', label: 'پایان یافته' },
];
const row = 'grid min-w-0 content-start gap-3 sm:gap-5';

export function SeriesCountsFields({ counts }: { counts: SeriesCounts }) {
  return <>
    {([['تعداد فصل‌ها', counts.seasons], ['تعداد قسمت‌ها', counts.episodes]] as const).map(([label, value]) => (
      <label key={label} className={row}>
        <span className="text-white/70">{label}</span>
        <input className={field} value={value} readOnly />
      </label>
    ))}
  </>;
}

export function SeriesAiringField() {
  const [value, setValue] = useState('');
  return <div className={row}>
    <span>وضعیت پخش</span>
    <input type="hidden" name="airingStatus" value={value} />
    <ContentSelect label="وضعیت پخش" placeholder="در حال پخش / پایان یافته"
      options={value ? statusOptions : statusOptions.slice(1)} value={value} onChange={setValue} />
  </div>;
}

export function SeriesEpisodeFields({ locked }: { locked: boolean }) {
  return <div className="grid min-w-0 gap-4 sm:grid-cols-2">
    <label className={row}>
      <span>شماره فصل</span>
      <input className={field} name="seasonNumber" inputMode="numeric" maxLength={10} readOnly={locked} required />
    </label>
    <label className={row}>
      <span>شماره قسمت</span>
      <input className={field} name="episodeNumber" inputMode="numeric" maxLength={10} readOnly={locked} required />
    </label>
  </div>;
}
