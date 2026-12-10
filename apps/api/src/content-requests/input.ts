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

export function groupPage(query: unknown) {
  const input = fields(query, ['after', 'limit']);
  const { limit } = favoritePage({ limit: input.limit });
  if (input.after === undefined) return { limit, after: null };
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
