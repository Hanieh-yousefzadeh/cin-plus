import { fields, invalid, number, uuid } from '../catalog/input.js';

export function favoritePage(query: unknown) {
  const input = fields(query, ['limit', 'after']);
  const after = input.after === undefined ? undefined : uuid(input.after);
  if (input.limit === undefined) return { after, limit: 20 };
  if (typeof input.limit !== 'string' || !/^[1-9]\d{0,2}$/.test(input.limit)) invalid();
  return { after, limit: number(Number(input.limit), 1, 100) };
}

export function ratingScore(body: unknown) {
  return number(fields(body, ['score']).score, 1, 4);
}
