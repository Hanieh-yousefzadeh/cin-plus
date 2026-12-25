import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CatalogPagination } from '../catalog/catalog-pagination';
import { MovieCard, type MovieCardData } from '../catalog/movie-card';
import { apiUrl } from '../homepage/api';

export type CollectionSearchParams = Promise<{ page?: string | string[] }>;
export type CollectionCard = MovieCardData & { path: string; kind: 'movie' | 'series'; access?: string | null };
type CollectionPage = { collection: { title: string; description: string | null }; items: CollectionCard[]; total: number };

const pageSize = 18;
const maxPage = Math.floor(100_000 / pageSize) + 1;

async function loadPage(slug: string, page: number): Promise<CollectionPage | null> {
  const response = await fetch(apiUrl(
    `/catalog/collections/${encodeURIComponent(slug)}?limit=${pageSize}&offset=${(page - 1) * pageSize}`,
  ), { cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Collection request failed.');
  return response.json();
}

async function resolvePage(slug: string, requested: number) {
  const first = await loadPage(slug, requested);
  if (!first) return null;
  const page = Math.max(1, Math.min(requested, Math.ceil(first.total / pageSize)));
  if (page === requested) return { ...first, page };
  const last = await loadPage(slug, page);
  return last ? { ...last, page } : null;
}

export async function PublicCollection({ slug, branded, searchParams, renderItems }: {
  slug: string;
  branded?: boolean;
  searchParams: CollectionSearchParams;
  renderItems?: (items: CollectionCard[]) => ReactNode;
}) {
  const { page: raw } = await searchParams;
  const requested = typeof raw === 'string' && /^\d+$/.test(raw)
    ? Math.max(1, Math.min(maxPage, Number(raw))) : 1;
  const result = await resolvePage(slug, requested).catch(() => undefined);
  if (result === null) notFound();
  if (!result) return <p className="mt-9" role="alert">دریافت آثار مجموعه ممکن نشد.</p>;
  const { title, description } = result.collection;

  const pathname = '/collections/' + encodeURIComponent(slug);
  return <section className={branded ? 'mt-25' : 'mx-auto max-w-7xl'} aria-label={title} dir="rtl">
    {!branded && <><h1 className="mb-6 text-[26px]">{title}</h1>
      {description && <p className="mb-6 text-sm leading-loose">{description}</p>}</>}
    {!result.items.length ? <p className="mt-9" role="status">نتیجه‌ای یافت نشد</p> :
      renderItems?.(result.items) ?? <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-6 lg:gap-x-6 lg:gap-y-10">
      {result.items.map(item => <MovieCard key={item.id} movie={item} />)}
    </ul>}
    {result.total > pageSize && <CatalogPagination page={result.page} pages={Math.ceil(result.total / pageSize)} label={'صفحه‌بندی ' + title}
      href={page => page === 1 ? pathname : `${pathname}?page=${page}`} />}
  </section>;
}
