export type Card = {
  id: string;
  title: string;
  year: number | null;
  imageKey: string | null;
  imdbScore?: number | null;
  path?: string;
};

export type Person = {
  id: string;
  firstName: string;
  lastName: string;
  homepageDisplayName?: string | null;
  imageKey: string;
};

export type RecentShelfItem = {
  id: string;
  title: string;
  originalReleaseDate: string;
  imageKey: string | null;
  imdbScore: number | null;
  genres: string[];
  path?: string;
};

export type ComingSoonItem = {
  id: string;
  kind: 'movie' | 'series';
  title: string;
  year: number | null;
  imageKey: string | null;
  originalReleaseDate: string;
  synopsis: string | null;
  genres: string[];
};

export type Homepage = {
  slider: Card[];
  sections: { id: string; title: string; items: Card[] }[];
  stars: Person[];
  recommendations: (Card & { genres: string[] })[];
  comingSoon?: ComingSoonItem[];
};

export function apiUrl(path: string): URL {
  const origin = new URL(process.env.CIN_API_BASE_URL ?? 'http://127.0.0.1:3000');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('CIN_API_BASE_URL must be an HTTP(S) origin.');
  }
  return new URL(path, origin);
}

export async function loadHomepage(): Promise<Homepage | null> {
  try {
    const response = await fetch(apiUrl('/homepage'), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const data = await response.json() as Homepage | null;
    if (!data || !Array.isArray(data.slider) || !Array.isArray(data.sections)
      || !data.sections.every(section => section && Array.isArray(section.items))
      || !Array.isArray(data.stars) || !Array.isArray(data.recommendations)
      || (data.comingSoon !== undefined && !Array.isArray(data.comingSoon))) return null;
    return data;
  } catch {
    return null;
  }
}

async function recentItemPaths(items: RecentShelfItem[], kind: 'movie' | 'series') {
  const missing = new Set(items.filter(item => !item.path).map(item => item.id));
  const paths = new Map<string, string>();
  const limit = 100;
  for (let offset = 0; missing.size && offset <= 100_000; offset += limit) {
    const response = await fetch(apiUrl(`/catalog/items?type=${kind}&limit=${limit}&offset=${offset}`), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) break;
    const { items: published } = await response.json() as { items: { id: string; path: string }[] };
    for (const item of published) {
      if (missing.delete(item.id)) paths.set(item.id, item.path);
    }
    if (published.length < limit) break;
  }
  return items.map(item => ({ ...item, path: item.path ?? paths.get(item.id) }));
}

export async function loadRecentShelf(kind: 'movie' | 'series'): Promise<RecentShelfItem[] | null> {
  try {
    const response = await fetch(apiUrl(kind === 'movie' ? '/homepage/recent-movies' : '/homepage/recent-series'), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const items: unknown = await response.json();
    if (!Array.isArray(items)) return null;
    return await recentItemPaths(items, kind).catch(() => items);
  } catch {
    return null;
  }
}
