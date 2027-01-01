export type ContentKind = 'movie' | 'series';
export type PublicationMode = 'publish' | 'coming-soon' | 'collection';
export type PublicationChoice = ({ mode: 'publish' | 'coming-soon' } | { mode: 'collection'; collectionId: string }) & {
  episodeIds?: string[];
};
export type SeriesCounts = { seasons: number; episodes: number };
export type EpisodeTarget = { seasonNumber: number; episodeNumber: number };
export type Option = { id: string; label: string };
export type Person = Option & { image?: string };
export type CreditRole = 'actor' | 'director';
export type CreditInput = ({ personId: string } | { name: string }) & { role: CreditRole };
export type SelectedCredit = ({ person: Person } | { name: string }) & { role: CreditRole };
export type FormInput = {
  kind: ContentKind; title: string; synopsis: string; year: string; score: string; runtime: string;
  country: string[]; language: string[]; ageRating: string; access: 'free' | 'subscription';
  genres: string[]; credits: CreditInput[];
  originalReleaseDate: string;
  series?: { titleFa: string; shortSynopsis: string; airingStatus: string };
};

export const isId = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

function token(value: string, max: number) {
  const result = value.trim().normalize('NFC');
  if (result.length > max || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(result)) throw new Error('متن واردشده معتبر نیست.');
  return result;
}

function number(value: string, min: number, max: number, decimal = false) {
  const digits = '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩';
  const normalized = value.trim().replace(/[۰-۹٠-٩]/g, digit => String(digits.indexOf(digit) % 10)).replace('٫', '.');
  if (!normalized) return null;
  const amount = Number(normalized);
  if (!(decimal ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(normalized) || amount < min || amount > max) {
    throw new Error('سال، مدت زمان یا امتیاز معتبر نیست.');
  }
  return amount;
}

export function seriesInput(input: NonNullable<FormInput['series']>) {
  const { airingStatus } = input;
  if (airingStatus !== '' && airingStatus !== 'airing' && airingStatus !== 'ended') {
    throw new Error('وضعیت پخش معتبر نیست.');
  }
  return {
    titleFa: token(input.titleFa, 250) || null,
    shortSynopsis: token(input.shortSynopsis.replace(/\s+/gu, ' '), 600) || null,
    airingStatus: airingStatus || null,
  };
}

export function episodeTarget(season: string, episode: string): EpisodeTarget {
  const seasonNumber = number(season, 1, 2147483647);
  const episodeNumber = number(episode, 1, 2147483647);
  if (!seasonNumber || !episodeNumber) throw new Error('شماره فصل و قسمت ویدیو را وارد کنید.');
  return { seasonNumber, episodeNumber };
}

export function catalogInput(input: FormInput, publication: PublicationChoice | null) {
  if (input.kind !== 'movie' && input.kind !== 'series') throw new Error('نوع محتوا معتبر نیست.');
  const title = token(input.title, 250);
  if (!title) throw new Error('عنوان اصلی را وارد کنید.');
  const year = number(input.year, 1, 9999);
  const genres = [...new Set(input.genres)];
  if (genres.length > 100 || genres.some(id => !isId(id))) throw new Error('ژانر انتخاب‌شده معتبر نیست.');
  if (publication && (year === null || !genres.length)) throw new Error('سال و دست‌کم یک ژانر را وارد کنید.');
  const releaseDate = input.originalReleaseDate;
  if (publication && publication.mode !== 'collection') {
    const date = new Date(releaseDate + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate) || releaseDate.startsWith('0000')
      || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== releaseDate) {
      throw new Error('تاریخ دقیق انتشار را وارد کنید.');
    }
  }
  if (!Array.isArray(input.credits) || input.credits.length > 200) throw new Error('عوامل انتخاب‌شده معتبر نیستند.');
  for (const credit of input.credits) {
    if (!credit || (credit.role !== 'actor' && credit.role !== 'director')) throw new Error('نقش عوامل معتبر نیست.');
    if ('personId' in credit) {
      if (typeof credit.personId !== 'string' || !isId(credit.personId)) throw new Error('عوامل انتخاب‌شده معتبر نیستند.');
    } else {
      personName(credit.name);
    }
  }
  if (input.access !== 'free' && input.access !== 'subscription') throw new Error('نوع دسترسی معتبر نیست.');
  if (!Array.isArray(input.country) || !Array.isArray(input.language) || input.country.length > 32 || input.language.length > 32) {
    throw new Error('حداکثر ۳۲ کشور یا زبان انتخاب کنید.');
  }
  return {
    title, year,
    ...(publication && publication.mode !== 'collection' && { originalReleaseDate: releaseDate }),
    country: [...new Set(input.country.map(value => token(value, 80)).filter(Boolean))],
    language: [...new Set(input.language.map(value => token(value, 80)).filter(Boolean))],
    synopsis: token(input.synopsis.replace(/\s+/gu, ' '), 1600) || null,
    imdbScore: number(input.score, 1, 10, true),
    runtimeMinutes: number(input.runtime, 1, 2147483647),
    ageRating: token(input.ageRating, 80) || null,
    ...(input.kind === 'movie' && { access: input.access }),
  };
}

const languageNames = new Intl.DisplayNames('fa', { type: 'language', fallback: 'none' });
const countryNames = new Intl.DisplayNames('fa', { type: 'region', fallback: 'none' });
const signLanguages = new Map([['ase', 'زبان اشاره آمریکایی'], ['kvk', 'زبان اشاره کره‌ای']]);

export function localizedOptions(values: string[], type: 'country' | 'language'): Option[] {
  const labels = new Map<string, Option>();
  for (const id of values) {
    const code = id.toLowerCase();
    let label = type === 'language' ? signLanguages.get(code) : undefined;
    try {
      label ??= type === 'country' ? countryNames.of(code.toUpperCase()) : languageNames.of(code);
    } catch { /* Catalog entries can already be Persian names rather than codes. */ }
    label ??= id.replace(/\p{Regional_Indicator}/gu, '').trim() || id;
    const previous = labels.get(label);
    if (!previous || (/^[a-z]/.test(code) && !/^[a-z]/i.test(previous.id))) labels.set(label, { id, label });
  }
  return [...labels.values()].sort((a, b) => a.label.localeCompare(b.label, 'fa'));
}

export function catalogSlug(title: string, suffix: string) {
  const base = title.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)?.join('-') ?? 'title';
  return [...base].slice(0, 70).join('').replace(/-$/u, '') + '-' + suffix;
}

export function personName(value: string) {
  if (typeof value !== 'string') throw new Error('نام واردشده معتبر نیست.');
  const fullName = token(value, 240).replace(/\s+/gu, ' ');
  const [firstName = '', ...words] = fullName.split(' ');
  const lastName = words.join(' ');
  if (!firstName || firstName.length > 120 || lastName.length > 120) throw new Error('نام واردشده معتبر نیست.');
  return { firstName, lastName, fullName };
}

export function personNameKey(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک')
    .replace(/[\u200c\u200d]/gu, ' ').replace(/\s+/gu, ' ').trim();
}
