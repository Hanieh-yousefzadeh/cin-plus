import { CatalogDestination } from '../../../../features/catalog/catalog-destination';
import type { MovieQuery } from '../../../../features/catalog/movies';

export default async function Page({ searchParams }: {
  searchParams: Promise<MovieQuery>;
}) {
  return <CatalogDestination kind="movie" mode="popular" query={await searchParams} />;
}
