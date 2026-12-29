import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { CatalogPage } from '../../../features/catalog/catalog-page';
import { adminSessionCookie, loadAdminCatalog, type AdminCatalogFilters } from '../../../lib/server/api';

export default async function AdminCatalogRoute({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [query, cookieStore] = await Promise.all([searchParams, cookies()]);
  const kind = query.tab === 'series' ? 'series' : 'movies';
  const draftKind = query.drafts === 'all' || query.drafts === 'movies' || query.drafts === 'series' ? query.drafts : null;
  const token = cookieStore.get(adminSessionCookie)?.value;
  if (!token) redirect('/login');

  const filters: AdminCatalogFilters = {
    status: query.status === 'draft' ? 'draft' : 'published',
    q: typeof query.q === 'string' && query.q.isWellFormed() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(query.q)
      && query.q.trim().normalize('NFC').length <= 250 ? query.q.trim().normalize('NFC') : '',
    genre: typeof query.genre === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(query.genre)
      ? query.genre.toLowerCase() : '',
    page: typeof query.page === 'string' && /^[1-9][0-9]{0,8}$/.test(query.page) ? Number(query.page) : 1,
  };
  const draftPage = typeof query.draftPage === 'string' && /^[1-9][0-9]{0,8}$/.test(query.draftPage)
    ? Number(query.draftPage) : 1;
  const [result, draftResult] = await Promise.all([
    loadAdminCatalog(token, kind, filters),
    draftKind ? loadAdminCatalog(token, draftKind, { status: 'draft', page: draftPage, q: '', genre: '' }) : null,
  ]);
  if (result.status === 'expired' || draftResult?.status === 'expired') redirect('/login');
  const data = result.status === 'ready' ? result.page : null;
  return <CatalogPage key={JSON.stringify([kind, filters])} kind={kind} filters={filters} data={data}
    drafts={draftKind ? { kind: draftKind, data: draftResult?.status === 'ready' ? draftResult.page : null } : null} />;
}
