import { useId } from 'react';
import type { Option, PublicationMode } from './content-input';
import { ContentSelect, field } from './content-select';
import { FormHeading } from './metadata-fields';

const modes: { id: PublicationMode; label: string }[] = [
  { id: 'publish', label: 'انتشار' },
  { id: 'coming-soon', label: 'به‌زودی' },
  { id: 'collection', label: 'انتشار در کالکشن' },
];

export function PublishingFields({ mode, onMode, collections, collectionId, onCollection }: {
  mode: PublicationMode | ''; onMode: (mode: PublicationMode) => void;
  collections: Option[] | null; collectionId: string; onCollection: (id: string) => void;
}) {
  const dateLabel = useId();
  return <section className="grid min-w-0 gap-5">
    <FormHeading icon="checklist">انتشار</FormHeading>
    <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2 sm:gap-6">
      <ContentSelect label="روش انتشار" placeholder="انتخاب روش انتشار" options={modes} value={mode}
        onChange={value => {
          const option = modes.find(option => option.id === value);
          if (option) onMode(option.id);
        }} />
      {mode === 'collection' ? (
        <div className="grid min-w-0 gap-2">
          <ContentSelect label="کالکشن" placeholder="انتخاب کالکشن" options={collections ?? []}
            value={collectionId} onChange={onCollection} disabled={!collections?.length} />
          {!collections?.length && <p className="m-0 text-sm text-white/70">
            {collections ? 'کالکشن قابل نمایش در صفحه اصلی وجود ندارد.' : 'فهرست کالکشن‌ها دریافت نشد.'}
          </p>}
        </div>
      ) : mode && (
        <label className="grid min-w-0 gap-2">
          <span id={dateLabel}>تاریخ دقیق انتشار (میلادی)</span>
          <input name="originalReleaseDate" aria-labelledby={dateLabel} type="date" dir="ltr" required
            className={field + ' scheme-dark'} />
        </label>
      )}
    </div>
  </section>;
}
