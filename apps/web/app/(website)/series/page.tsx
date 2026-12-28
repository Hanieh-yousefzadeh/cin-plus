import { CatalogDestination } from '../../../features/catalog/catalog-destination';
import type { MovieQuery } from '../../../features/catalog/movies';

export const metadata = { title: 'سریال‌ها | CIN+' };

export default async function Page({ searchParams }: { searchParams: Promise<MovieQuery> }) {
  return <CatalogDestination kind="series" query={await searchParams} />;
}
