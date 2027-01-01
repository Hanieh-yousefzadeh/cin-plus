import Link from 'next/link';
import { PlaybackIcon } from './playback-controls';

type CatalogOption = { id: string; label: string };
export type EpisodeOption = CatalogOption & { number?: number | null };
export type SeriesCatalog = {
  query: string; titles: CatalogOption[]; title?: string; page: number; pageCount: number;
  seasons: CatalogOption[]; season?: string; episodes: EpisodeOption[]; episode?: string;
  catalogUnavailable: boolean;
};

const field = 'min-h-12 w-full min-w-0 rounded-xl border border-white/10 bg-[#212121] px-4 text-sm focus-visible:outline-2 focus-visible:outline-[#a879ee]';

export function episodeLabel(episode: EpisodeOption) {
  return episode.number == null ? episode.label : 'قسمت ' + String(episode.number).padStart(2, '0');
}

function CatalogSelect({ name, label, options, value }: {
  name: string; label: string; options: CatalogOption[]; value?: string;
}) {
  return <label className="grid min-w-0 gap-1 text-xs">
    {label}
    <select key={value} name={name} defaultValue={value ?? ''} className={field + ' cursor-pointer'}
      onChange={event => event.currentTarget.form?.requestSubmit()}>
      {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  </label>;
}

export function SeriesEpisodes({ catalog }: { catalog: SeriesCatalog }) {
  const { query, title, titles, page, pageCount, season, seasons, episodes, episode, catalogUnavailable } = catalog;
  const pageLink = (index: number) => '/playback?' + new URLSearchParams({ kind: 'series', q: query, page: String(index) });
  return <section id="series-episodes" aria-labelledby="series-episodes-title"
    className="grid min-w-0 content-start gap-4 rounded-2xl bg-[#111111] p-3 sm:min-h-[310px] sm:p-6">
    <h2 id="series-episodes-title" className="mb-3! flex items-center gap-2 text-sm! font-normal! [&>svg]:size-4">
      <PlaybackIcon name="arrow" />تمامی قسمت‌ها
    </h2>
    <details className="group min-w-0">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-xl bg-[#191919] px-4 py-2 text-xs focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
        <span className="truncate">{seasons.find(item => item.id === season)?.label ?? 'انتخاب سریال و فصل'}</span>
        <span className="group-open:rotate-45"><PlaybackIcon name="plus" /></span>
      </summary>
      <form action="/playback" className="mt-3 grid gap-3">
        <input type="hidden" name="kind" value="series" />
        <input type="hidden" name="page" value={page} />
        <div className="flex items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1 text-xs">نام محتوا
            <input key={query} name="q" defaultValue={query} type="search" maxLength={250} className={field} />
          </label>
          <button className="min-h-12 shrink-0 cursor-pointer rounded-xl bg-[#5830e5] px-3 text-sm" type="submit" name="search" value="1">جستجو</button>
        </div>
        {titles.length > 0 && <CatalogSelect name="title" label="سریال" options={titles} value={title} />}
        {seasons.length > 0 && <CatalogSelect name="season" label="فصل" options={seasons} value={season} />}
      </form>
      {pageCount > 1 && <nav aria-label="صفحه‌های کاتالوگ" className="mt-3 flex items-center justify-between gap-2 text-xs">
        {page > 1 ? <Link href={pageLink(page - 1)} className="rounded-lg border border-white/20 px-3 py-2">قبلی</Link> : <span />}
        <bdi>{page} / {pageCount}</bdi>
        {page < pageCount ? <Link href={pageLink(page + 1)} className="rounded-lg border border-white/20 px-3 py-2">بعدی</Link> : <span />}
      </nav>}
    </details>
    {catalogUnavailable ? <p className="text-sm text-red-300" role="alert">دریافت فهرست محتوا ممکن نشد.</p>
      : episodes.length === 0 ? <p className="text-sm text-white/65" role="status">قسمت منتشرشده‌ای یافت نشد.</p> : null}
    {title && season && episodes.length > 0 && <nav aria-label="قسمت‌های فصل" className="flex flex-wrap gap-2">
      {episodes.map(item => <Link key={item.id} aria-current={episode === item.id ? 'page' : undefined} title={item.label}
        href={'/playback?' + new URLSearchParams({ kind: 'series', q: query, page: String(page), title, season, episode: item.id })}
        className="inline-flex min-h-9 items-center rounded-lg bg-[#212121] px-3 text-xs hover:bg-white/10 focus-visible:outline-2 aria-[current=page]:bg-[#2b2b2b]">
        {episodeLabel(item)}
      </Link>)}
    </nav>}
  </section>;
}
