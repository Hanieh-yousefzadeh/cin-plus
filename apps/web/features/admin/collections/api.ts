export type Collection = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  publishedAt: string | null;
  revision: number;
};

export type CollectionDetail = Collection & { itemIds: string[] };
export type TitleKind = 'movie' | 'series';
export type Title = { id: string; title: string; kind: TitleKind; access?: string | null; year?: number | null };
type AdminTitle = { id: string; title: string; kind: TitleKind; release_year: number | null;
  playable: { access_level: string } | null };

export class AdminRequestError extends Error {
  constructor(readonly status: number) {
    super('Collection request failed.');
  }
}

export async function adminRequest<T>(path = '', options: {
  method?: 'POST' | 'PATCH' | 'PUT';
  body?: object;
  signal?: AbortSignal;
} = {}): Promise<T> {
  const response = await fetch('/api/admin/collections' + path, {
    method: options.method ?? 'GET',
    cache: 'no-store',
    signal: options.signal,
    ...(options.body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options.body) }),
  });
  if (!response.ok) throw new AdminRequestError(response.status);
  return response.json();
}

export async function loadTitle(id: string, signal: AbortSignal): Promise<Title> {
  const item = await adminRequest<AdminTitle>('/item/' + id, { signal });
  return { id: item.id, title: item.title, kind: item.kind, year: item.release_year, access: item.playable?.access_level };
}
