import { fields, invalid, number, text } from '../catalog/input.js';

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
