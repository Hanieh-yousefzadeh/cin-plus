import { notFound, redirect } from 'next/navigation';

export default async function LegacyCatalogRoute({ params, searchParams }: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ kind }, query] = await Promise.all([params, searchParams]);
  if (kind !== 'movies' && kind !== 'series') notFound();

  const tab = query.tab === 'movies' || query.tab === 'series' ? query.tab : kind;
  const destination = new URLSearchParams();
  if (tab === 'series') destination.set('tab', tab);
  for (const key of ['status', 'q', 'genre', 'page']) {
    const value = query[key];
    if (typeof value === 'string' && value) destination.set(key, value);
  }
  const search = destination.toString();
  redirect('/catalogs' + (search ? '?' + search : ''));
}
