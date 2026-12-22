import type { MovieCardData } from '../catalog/movie-card';
import { readCatalog } from '../catalog/movies';

// Temporary fallback until the published collection has been backfilled.
const slugs = [
  'avengers-doomsday', 'spider-man-brand-new-day', 'the-fantastic-four-first-steps',
  'thunderbolts', 'captain-america-brave-new-world', 'deadpool-wolverine', 'the-marvels',
  'guardians-of-the-galaxy-vol-3', 'ant-man-and-the-wasp-quantumania',
  'black-panther-wakanda-forever', 'thor-love-and-thunder', 'doctor-strange-in-the-multiverse-of-madness',
  'spider-man-no-way-home', 'eternals', 'shang-chi-and-the-legend-of-the-ten-rings',
  'black-widow', 'spider-man-far-from-home', 'avengers-endgame', 'captain-marvel',
  'ant-man-and-the-wasp', 'avengers-infinity-war', 'black-panther', 'thor-ragnarok',
  'spider-man-homecoming', 'guardians-of-the-galaxy-vol-2', 'doctor-strange',
  'captain-america-civil-war', 'ant-man', 'avengers-age-of-ultron', 'guardians-of-the-galaxy',
  'captain-america-the-winter-soldier', 'thor-the-dark-world', 'iron-man-3',
  'the-avengers', 'captain-america-the-first-avenger', 'thor', 'iron-man-2',
  'the-incredible-hulk', 'iron-man',
] as const;

const batchSize = 100;

type CatalogMovie = Pick<MovieCardData, 'id' | 'title' | 'year' | 'imageKey'> & {
  path: string;
};

async function loadPublishedMovies() {
  const movies = new Map<string, CatalogMovie>();
  for (let offset = 0; offset <= 100_000; offset += batchSize) {
    const { items } = await readCatalog<{ items: CatalogMovie[] }>(
      `/catalog/items?type=movie&limit=${batchSize}&offset=${offset}`,
    );
    for (const movie of items) movies.set(movie.path, movie);
    if (items.length < batchSize) break;
  }
  return slugs.flatMap(slug => {
    const movie = movies.get(`/catalog/movies/${slug}`);
    return movie ? [movie] : [];
  });
}

export async function loadLegacyMarvelPage(requested: number, limit: number) {
  const movies = await loadPublishedMovies();
  const total = movies.length;
  const page = Math.max(1, Math.min(requested, Math.ceil(total / limit)));
  const items = await Promise.all(movies.slice((page - 1) * limit, page * limit).map(async movie => {
    const { genres } = await readCatalog<Pick<MovieCardData, 'genres'>>(movie.path);
    return { ...movie, genres };
  }));
  return { items, total, page };
}
