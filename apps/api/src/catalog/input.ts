export class CatalogError extends Error {
  constructor(readonly status: 400 | 401 | 404 | 409 | 503, message: string) {
    super(message);
  }
}

export function invalid(): never {
  throw new CatalogError(400, 'Invalid catalog request.');
}

export function fields(body: unknown, allowed: readonly string[]) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) invalid();
  return body as Record<string, unknown>;
}

export function text(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.isWellFormed() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) invalid();
  const result = value.trim().normalize('NFC');
  if (!result || result.length > limit) invalid();
  return result;
}

export function key(value: unknown) {
  return text(value, 80).toLowerCase();
}

export function slug(value: unknown) {
  const result = text(value, 100).toLowerCase();
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(result)) invalid();
  return result;
}

export function uuid(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) invalid();
  return value.toLowerCase();
}

export function number(value: unknown, min = 0, max = 2_147_483_647) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) invalid();
  return value;
}

export function access(value: unknown) {
  if (value !== 'free' && value !== 'subscription') invalid();
  return value;
}

function keys(value: unknown) {
  if (!Array.isArray(value) || value.length > 32) invalid();
  return [...new Set(value.map(key))];
}

export const metadataFields = ['title', 'country', 'language', 'year', 'ageRating', 'imageKey'] as const;

export function metadata(body: Record<string, unknown>) {
  return {
    title: body.title === undefined ? undefined : text(body.title, 250),
    countries: body.country === undefined ? undefined : keys(body.country),
    languages: body.language === undefined ? undefined : keys(body.language),
    release_year: body.year === undefined ? undefined : body.year === null ? null : number(body.year, 1, 9999),
    age_rating: body.ageRating === undefined ? undefined : body.ageRating === null ? null : key(body.ageRating),
    image_key: body.imageKey === undefined ? undefined : body.imageKey === null ? null : text(body.imageKey, 512),
  };
}

export function draft(body: unknown, kind: 'movie' | 'series' | 'episode') {
  const input = fields(body, [...metadataFields, 'slug', ...(kind === 'series' ? [] : ['access']),
    ...(kind === 'episode' ? ['episodeNumber'] : [])]);
  return {
    data: { ...metadata(input), title: text(input.title, 250) },
    slug: slug(input.slug),
    access: kind === 'series' ? undefined : access(input.access),
    episodeNumber: kind === 'episode' ? number(input.episodeNumber) : undefined,
  };
}
