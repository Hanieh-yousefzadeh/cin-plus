import { CatalogDestination } from '../../../features/catalog/catalog-destination';
import type { MovieQuery } from '../../../features/catalog/movies';

export const metadata = { title: 'فیلم‌ها | CIN+' };

export default async function Page({ searchParams }: { searchParams: Promise<MovieQuery> }) {
  return <CatalogDestination kind="movie" query={await searchParams} />;
}
