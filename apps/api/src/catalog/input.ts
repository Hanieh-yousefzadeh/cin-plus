export class CatalogError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 503;

  constructor(status: 400 | 401 | 403 | 404 | 409 | 503, message: string) {
    super(message);
    this.status = status;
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

export const metadataFields = ['title', 'country', 'language', 'year', 'ageRating', 'imageKey', 'imdbScore', 'originalReleaseDate', 'runtimeMinutes'] as const;
export const upcomingFields = ['status', 'synopsis'] as const;

export function publicationStatus(value: unknown) {
  if (value !== undefined && value !== 'draft' && value !== 'published' && value !== 'coming_soon') invalid();
  return value;
}

export function synopsis(value: unknown) {
  return value === undefined || value === null ? value : text(value, 1600);
}

export function seriesEditorDetails(body: unknown) {
  const { titleFa, shortSynopsis, airingStatus } = fields(body, ['titleFa', 'shortSynopsis', 'airingStatus']);
  if (airingStatus !== null && airingStatus !== 'airing' && airingStatus !== 'ended') invalid();
  return {
    title_fa: titleFa === null ? null : text(titleFa, 250),
    short_synopsis: shortSynopsis === null ? null : text(shortSynopsis, 600),
    airing_status: airingStatus,
  };
}

export function requireUpcomingReleaseDate(isComingSoon: boolean, date: Date | null | undefined) {
  if (isComingSoon && !date) throw new CatalogError(400, 'Coming Soon requires an original release date.');
}

function originalReleaseDate(value: unknown) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) invalid();
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid();
  return date;
}

export function metadata(body: Record<string, unknown>) {
  const score = body.imdbScore;
  if (score !== undefined && score !== null
    && (typeof score !== 'number' || !Number.isFinite(score) || score < 1 || score > 10)) invalid();
  return {
    title: body.title === undefined ? undefined : text(body.title, 250),
    countries: body.country === undefined ? undefined : keys(body.country),
    languages: body.language === undefined ? undefined : keys(body.language),
    release_year: body.year === undefined ? undefined : body.year === null ? null : number(body.year, 1, 9999),
    ...(body.runtimeMinutes !== undefined && {
      runtime_minutes: body.runtimeMinutes === null ? null : number(body.runtimeMinutes, 1),
    }),
    original_release_date: originalReleaseDate(body.originalReleaseDate),
    imdb_score: score,
    age_rating: body.ageRating === undefined ? undefined : body.ageRating === null ? null : key(body.ageRating),
    image_key: body.imageKey === undefined ? undefined : body.imageKey === null ? null : opaqueFileKey(body.imageKey),
  };
}

export function draft(body: unknown, kind: 'movie' | 'series' | 'episode') {
  const input = fields(body, [...metadataFields, 'slug', ...(kind === 'series' ? [] : ['access']),
    ...(kind === 'episode' ? ['episodeNumber'] : upcomingFields)]);
  const data = metadata(input);
  const status = publicationStatus(input.status);
  requireUpcomingReleaseDate(status === 'coming_soon', data.original_release_date);
  return {
    data: { ...data, title: text(input.title, 250) },
    ...(status !== undefined && { status }),
    ...(input.synopsis !== undefined && { synopsis: synopsis(input.synopsis) }),
    slug: slug(input.slug),
    access: kind === 'series' ? undefined : access(input.access),
    episodeNumber: kind === 'episode' ? number(input.episodeNumber) : undefined,
  };
}

export function opaqueFileKey(value: unknown) {
  // A storage reference is a key, never an absolute URL or a local file path.
  const result = text(value, 512);
  if (!/^[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)*$/u.test(result)
      || result.split('/').some(segment => segment === '.' || segment === '..')) invalid();
  return result;
}

export function personInput(body: unknown) {
  const input = fields(body, ['firstName', 'lastName', 'fullName', 'homepageDisplayName', 'imageKey']);
  const { fullName, homepageDisplayName } = input;
  const firstName = text(input.firstName, 120);
  const canonicalName = fullName == null ? fullName : text(fullName, 240);
  const mononym = input.lastName === '' && canonicalName === firstName && !/\s/u.test(firstName);
  return {
    first_name: firstName,
    last_name: mononym ? '' : text(input.lastName, 120),
    full_name: canonicalName,
    homepage_display_name: homepageDisplayName == null ? homepageDisplayName : text(homepageDisplayName, 120),
    image_key: input.imageKey === null ? null : opaqueFileKey(input.imageKey),
  };
}

export function creditInput(body: unknown) {
  const { credits } = fields(body, ['credits']);
  if (!Array.isArray(credits) || credits.length > 200) invalid();
  const unique = new Set<string>();
  return credits.map((value, display_order) => {
    const input = fields(value, ['personId', 'role']);
    const person_id = uuid(input.personId);
    const role = input.role;
    if (role !== 'actor' && role !== 'director') invalid();
    const id = person_id + ':' + role;
    if (unique.has(id)) invalid();
    unique.add(id);
    return { person_id, role, display_order };
  });
}

export function classifications(body: unknown) {
  const { ids } = fields(body, ['ids']);
  if (!Array.isArray(ids) || ids.length > 100) invalid();
  return [...new Set(ids.map(uuid))];
}
