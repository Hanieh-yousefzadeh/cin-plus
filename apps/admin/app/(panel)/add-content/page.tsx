import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { homepageCollectionOrder } from '../../../../../shared/homepage-collections';
import { ContentForm } from '../../../features/add-content/content-form';
import type { Option } from '../../../features/add-content/content-input';
import { adminSessionCookie, apiRequest, bearer, loadDashboard, loadHomepageCollections } from '../../../lib/server/api';

type Genre = { id: string; name: string };
type Facets = { facets?: { countries: string[]; ageRatings: string[] }; items?: { language: string[] }[] };

function loadCatalog(kind: 'movie' | 'series') {
  return load<Facets>('/catalog/items?type=' + kind + '&facets=1&limit=100');
}

async function load<T>(path: string, token?: string): Promise<T | null> {
  const response = await apiRequest(path, { headers: token ? bearer(token) : undefined }).catch(() => null);
  if (response?.status === 401 && token) redirect('/login');
  return response?.ok ? await response.json().catch(() => null) : null;
}

export default async function AddContentPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const kind = (await searchParams).kind === 'series' ? 'series' : 'movie';
  const [genres, catalog, dashboard, collections, movieCatalog] = await Promise.all([
    load<Genre[]>('/admin/catalog/genres', token),
    loadCatalog(kind),
    loadDashboard(token, '30d', 'current'),
    loadHomepageCollections(token),
    kind === 'series' ? loadCatalog('movie') : null,
  ]);
  if (dashboard.status === 'expired' || collections.status === 'expired') redirect('/login');
  const username = dashboard.status === 'ready' ? dashboard.snapshot.admin.username : undefined;
  const genreOptions: Option[] = (genres ?? []).map(genre => ({ id: genre.id, label: genre.name }));
  const collectionOptions = collections.status === 'ready' ? homepageCollectionOrder.flatMap(slug =>
    collections.data.collections.filter(row => row.slug === slug && row.publishedAt && row.homepageBannerVisible)
      .map(row => ({ id: row.id, label: row.title }))) : null;
  const metadataCatalogs = [catalog, movieCatalog];
  return <ContentForm key={kind} kind={kind} username={username} genres={genreOptions} collections={collectionOptions}
    available={{ genres: genres !== null, catalog: catalog !== null }}
    countries={[...new Set(metadataCatalogs.flatMap(source => source?.facets?.countries ?? []))]}
    languages={[...new Set(metadataCatalogs.flatMap(source => source?.items?.flatMap(item => item.language) ?? []))].sort()}
    ageRatings={catalog?.facets?.ageRatings ?? []} />;
}
