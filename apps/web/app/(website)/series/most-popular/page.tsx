import { CatalogDestination } from '../../../../features/catalog/catalog-destination';
import type { MovieQuery } from '../../../../features/catalog/movies';

export default async function Page({ searchParams }: {
  searchParams: Promise<MovieQuery>;
}) {
  return <CatalogDestination kind="series" mode="popular" query={await searchParams} />;
}
