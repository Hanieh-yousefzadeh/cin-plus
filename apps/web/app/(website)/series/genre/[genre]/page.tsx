import { CatalogDestination } from '../../../../../features/catalog/catalog-destination';
import type { MovieQuery } from '../../../../../features/catalog/movies';

export default async function Page({ searchParams, params }: {
  searchParams: Promise<MovieQuery>; params: Promise<{ genre: string }>;
}) {
  return <CatalogDestination kind="series" mode="genre" query={await searchParams} genre={(await params).genre} />;
}
