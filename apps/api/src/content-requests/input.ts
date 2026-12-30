import { favoritePage } from '../interactions/input.ts';
import { fields, invalid, number, text, uuid } from '../catalog/input.ts';

export const requestTitleLimit = 250;
export const requestDescriptionLimit = 2000;

export function contentRequestInput(body: unknown) {
  const input = fields(body, ['title', 'kind', 'year', 'description']);
  const title = text(input.title, requestTitleLimit);
  const kind = input.kind;
  if (kind !== 'movie' && kind !== 'series') invalid();
  return {
    title,
    normalizedTitle: text(title.toLowerCase(), requestTitleLimit),
    kind,
    year: input.year == null ? null : number(input.year, 1, 9999),
    description: input.description == null ? null : text(input.description, requestDescriptionLimit),
  };
}

export function feedbackPage(input: Record<string, unknown>): {
  page: number | undefined; from?: Date; to?: Date; kind?: 'movie' | 'series';
} {
  const { kind } = input;
  if (kind !== undefined && kind !== 'movie' && kind !== 'series') invalid();
  function day(value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid();
    const date = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) invalid();
    return date;
  }
  const from = day(input.from);
  const last = day(input.to);
  if (from && last && from > last) invalid();
  const to = last ? new Date(last.valueOf() + 86400000) : undefined;
  if (input.page === undefined) {
    if (from || to || kind !== undefined || input.status !== undefined) invalid();
    return { page: undefined, from, to };
  }
  if (input.after !== undefined || typeof input.page !== 'string' || !/^[1-9]\d{0,8}$/.test(input.page)) invalid();
  return { page: Number(input.page), from, to, kind };
}

export function groupPage(query: unknown): Partial<ReturnType<typeof feedbackPage>> & {
  limit: number; after: { count: number; id: string } | null; status?: 'pending' | 'accepted' | 'rejected';
} {
  const input = fields(query, ['after', 'limit', 'page', 'from', 'to', 'kind', 'status']);
  const numbered = feedbackPage(input);
  const { status } = input;
  if (status !== undefined && status !== 'pending' && status !== 'accepted' && status !== 'rejected') invalid();
  const { limit } = favoritePage({ limit: input.limit });
  if (input.after === undefined) return { limit, after: null, ...(numbered.page === undefined ? {} : { ...numbered, status }) };
  if (typeof input.after !== 'string') invalid();
  const cursor = /^(0|[1-9][0-9]{0,15}):([0-9a-f-]{36})$/i.exec(input.after);
  if (!cursor || cursor[0] !== input.after) invalid();
  const count = Number(cursor[1]);
  if (!Number.isSafeInteger(count)) invalid();
  return { limit, after: { count, id: uuid(cursor[2]) } };
}

export function requestDecision(body: unknown) {
  const { status } = fields(body, ['status']);
  if (status !== 'accepted' && status !== 'rejected') invalid();
  return status;
}
