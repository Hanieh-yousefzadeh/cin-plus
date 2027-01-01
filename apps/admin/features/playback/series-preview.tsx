import { useState, type ComponentProps } from 'react';
import { PlaybackPreview } from './movie-preview';
import { PlaybackIcon, PlaybackSetting, previewSource } from './playback-controls';
import { episodeLabel, SeriesEpisodes, type SeriesCatalog } from './series-episodes';

const editions = [
  { value: '', label: 'نسخهٔ موجود' },
  { value: 'persian_dubbed', label: 'دوبله فارسی' },
  { value: 'original_fa_burned', label: 'زیرنویس فارسی' },
];

const accessLabels = [
  'دسترسی پخش فصل بعدی',
  'دسترسی پخش قسمت بعدی',
  'دسترسی پخش دوبله فارسی',
];

function SeriesAccess() {
  return <section aria-label="مدیریت پخش سریال" className="mt-2 grid gap-5">
    <h3 className="my-0 flex items-center gap-2 text-base font-normal"><PlaybackIcon name="episodes" />مدیریت پخش سریال</h3>
    <fieldset disabled aria-describedby="series-access-note" className="m-0 grid gap-5 border-0 p-0">
      {accessLabels.map(label => <label key={label} className="flex items-center gap-4 text-xs">
        <input type="checkbox" role="switch"
          className="relative m-0 h-6 w-12 shrink-0 appearance-none rounded-full bg-[#15171b] after:absolute after:inset-e-1 after:inset-y-[3px] after:size-[18px] after:rounded-full after:bg-[#d9d9d9] after:content-['']" />
        {label}
      </label>)}
    </fieldset>
    <p id="series-access-note" className="text-xs text-white/60">تنظیم دسترسی از این صفحه در دسترس نیست.</p>
  </section>;
}

export function SeriesPreview({ catalog, playback, ...preview }: Omit<ComponentProps<typeof PlaybackPreview>, 'series'> & { catalog: SeriesCatalog }) {
  const [edition, setEdition] = useState('');
  const available = playback?.sources.filter(item => !edition || item.edition === edition) ?? [];
  const source = previewSource(available, preview.quality);
  const season = catalog.seasons.find(item => item.id === catalog.season);
  const episode = catalog.episodes.find(item => item.id === catalog.episode);
  const editionName = editions.find(item => item.value === (edition || source?.edition))?.label;
  const metadata = [season?.label, editionName, episode && episodeLabel(episode)].filter(Boolean).join(' – ');
  const watchHref = preview.watchHref && edition ? preview.watchHref + '?edition=' + encodeURIComponent(edition) : preview.watchHref;
  const unavailableMessage = !playback ? 'برای پیش‌نمایش، یک قسمت منتشرشده را انتخاب کنید.'
    : playback.issue === 'restricted' ? 'پخش این محتوا به حساب بیننده و اشتراک فعال نیاز دارد.'
      : playback.issue === 'unavailable' ? 'دریافت وضعیت پخش ممکن نشد.'
        : watchHref ? 'پیش‌نمایش آنلاین را در پخش‌کننده سایت باز کنید.' : 'نسخه‌ای برای پیش‌نمایش در دسترس نیست.';

  return <PlaybackPreview {...preview} watchHref={watchHref} playback={playback && { ...playback, sources: available }} series={{
    metadata, unavailableMessage, catalog: <SeriesEpisodes catalog={catalog} />, accessControls: <SeriesAccess />,
    editionControl: <PlaybackSetting label="زبان و زیرنویس" value={edition} onChange={setEdition} options={editions} />,
  }} />;
}
