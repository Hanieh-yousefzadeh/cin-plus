'use server';

import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { adminSessionCookie, apiRequest, bearer } from '../../lib/server/api';
import { catalogInput, catalogSlug, isId, personName, personNameKey, seriesInput, type ContentKind, type CreditInput,
  type EpisodeTarget, type FormInput, type PublicationChoice } from './content-input';

async function request(path: string, token: string, method = 'GET', payload?: object) {
  const headers = payload ? { ...bearer(token), 'Content-Type': 'application/json' } : bearer(token);
  return apiRequest('/admin/catalog' + path, { method, headers, body: payload && JSON.stringify(payload) }).catch(() => null);
}

async function activeDraft(id: string, kind: ContentKind, token: string) {
  if (!isId(id)) return false;
  const response = await request('/items/' + id, token);
  if (!response?.ok) return false;
  const item = await response.json().catch(() => null);
  return item?.kind === kind && item.published_at === null && item.deleted_at === null && !item.is_coming_soon;
}

type CatalogPerson = { id: string; full_name: string | null; first_name: string; last_name: string };

async function resolveCredits(input: CreditInput[], token: string) {
  const names = new Map<string, Set<string>>();
  if (input.some(credit => 'name' in credit)) {
    const response = await request('/people', token);
    const people: CatalogPerson[] | null = response?.ok ? await response.json().catch(() => null) : null;
    if (!Array.isArray(people)) throw new Error('فهرست عوامل دریافت نشد. دوباره تلاش کنید.');
    for (const person of people) {
      for (const name of [person.full_name, person.first_name + ' ' + person.last_name]) {
        if (!name) continue;
        const key = personNameKey(name);
        const ids = names.get(key) ?? new Set<string>();
        ids.add(person.id);
        names.set(key, ids);
      }
    }
  }
  // Check all manual names before creating any people, so ambiguous matches cannot leave partial writes.
  for (const credit of input) {
    if ('name' in credit && (names.get(personNameKey(credit.name))?.size ?? 0) > 1) {
      throw new Error('چند نفر با نام «' + credit.name + '» وجود دارند. فرد موردنظر را از جستجو انتخاب کنید.');
    }
  }
  const resolved = new Map<string, { personId: string; role: CreditInput['role'] }>();
  for (const credit of input) {
    let id: string | undefined;
    if ('personId' in credit) {
      id = credit.personId;
    } else {
      const person = personName(credit.name);
      const key = personNameKey(person.fullName);
      id = names.get(key)?.values().next().value;
      if (!id) {
        const response = await request('/people', token, 'POST', { ...person, imageKey: null });
        const created = response?.ok ? await response.json().catch(() => null) : null;
        const createdId: unknown = created?.id;
        if (typeof createdId !== 'string' || !isId(createdId)) {
          throw new Error('ثبت نام «' + person.fullName + '» تأیید نشد. دوباره تلاش کنید.');
        }
        id = createdId;
        names.set(key, new Set([id]));
      }
    }
    if (!id) throw new Error('شناسه عامل دریافت نشد.');
    resolved.set(id + ':' + credit.role, { personId: id, role: credit.role });
  }
  return [...resolved.values()];
}

export async function saveContentDraft(input: FormInput, existingId: string | null, publication: PublicationChoice | null) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) return { id: existingId, error: 'برای ذخیره دوباره وارد پنل شوید.' };
  let data: ReturnType<typeof catalogInput>;
  let details: ReturnType<typeof seriesInput> | undefined;
  try {
    data = catalogInput(input, publication);
    if (input.kind === 'series' && input.series) details = seriesInput(input.series);
  } catch (error) {
    return { id: existingId, error: error instanceof Error ? error.message : 'اطلاعات فرم معتبر نیست.' };
  }
  let id = existingId;
  if (!id) {
    const path = input.kind === 'movie' ? '/movies' : '/series';
    const response = await request(path, token, 'POST', {
      ...data, slug: catalogSlug(data.title, randomUUID().slice(0, 8)), status: 'draft',
    });
    const created = response?.ok ? await response.json().catch(() => null) : null;
    if (typeof created?.id !== 'string' || !isId(created.id)) return { id, error: 'ایجاد پیش‌نویس تأیید نشد.' };
    id = created.id;
  } else {
    if (!await activeDraft(id, input.kind, token)) return { id, error: 'پیش‌نویس قابل ویرایش نیست.' };
    if (!(await request('/items/' + id, token, 'PATCH', data))?.ok) return { id, error: 'ذخیره اطلاعات اصلی انجام نشد.' };
  }
  if (details && !(await request('/series/' + id + '/details', token, 'PUT', details))?.ok) {
    return { id, error: 'جزئیات سریال ذخیره نشد. دوباره تلاش کنید.' };
  }
  if (!(await request('/items/' + id + '/genres', token, 'PUT', { ids: input.genres }))?.ok) {
    return { id, error: 'پیش‌نویس ایجاد شد. ذخیره ژانرها انجام نشد.' };
  }
  let credits: Awaited<ReturnType<typeof resolveCredits>>;
  try {
    credits = await resolveCredits(input.credits, token);
  } catch (error) {
    return { id, error: error instanceof Error ? error.message : 'ذخیره عوامل انجام نشد.' };
  }
  if (!(await request('/items/' + id + '/credits', token, 'PUT', { credits }))?.ok) {
    return { id, error: 'پیش‌نویس ایجاد شد. ذخیره عوامل انجام نشد.' };
  }
  revalidatePath('/catalogs');
  return { id, error: null };
}

type CatalogSeason = { id: string; season_number: number; deleted_at: string | null; published_at: string | null };
type CatalogEpisode = { id: string; deleted_at: string | null; published_at: string | null; playable: { episode_number: number } };

async function catalogList<T>(path: string, token: string): Promise<T[]> {
  const response = await request(path, token);
  const rows: unknown = response?.ok ? await response.json().catch(() => null) : null;
  if (!Array.isArray(rows)) throw new Error('فهرست فصل‌ها یا قسمت‌ها دریافت نشد. دوباره تلاش کنید.');
  return rows;
}

async function saveSeriesEpisode(id: string, target: EpisodeTarget, access: FormInput['access'], runtime: number | null) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token || !await activeDraft(id, 'series', token)) throw new Error('پیش‌نویس سریال در دسترس نیست.');
  const { seasonNumber, episodeNumber } = target;
  if (![seasonNumber, episodeNumber].every(value => Number.isInteger(value) && value > 0 && value <= 2147483647)) {
    throw new Error('شماره فصل یا قسمت معتبر نیست.');
  }
  const seasonPath = '/series/' + id + '/seasons';
  let seasons = await catalogList<CatalogSeason>(seasonPath, token);
  if (!seasons.some(row => row.season_number === seasonNumber)) {
    await request(seasonPath, token, 'POST', { seasonNumber, slug: 'season-' + seasonNumber });
    seasons = await catalogList<CatalogSeason>(seasonPath, token);
  }
  const season = seasons.find(row => row.season_number === seasonNumber);
  if (!season || season.deleted_at || season.published_at || !isId(season.id)) throw new Error('فصل قابل ویرایش نیست.');

  const episodePath = '/seasons/' + season.id + '/episodes';
  let episodes = await catalogList<CatalogEpisode>(episodePath, token);
  if (!episodes.some(row => row.playable?.episode_number === episodeNumber)) {
    await request(episodePath, token, 'POST', {
      episodeNumber, title: 'قسمت ' + episodeNumber, slug: 'episode-' + episodeNumber, access, runtimeMinutes: runtime,
    });
    episodes = await catalogList<CatalogEpisode>(episodePath, token);
  }
  const episode = episodes.find(row => row.playable?.episode_number === episodeNumber);
  if (!episode || episode.deleted_at || episode.published_at || !isId(episode.id)) throw new Error('قسمت قابل ویرایش نیست.');
  if (!(await request('/items/' + episode.id, token, 'PATCH', { access, runtimeMinutes: runtime }))?.ok) {
    throw new Error('دسترسی یا مدت زمان قسمت ذخیره نشد.');
  }
  const activeSeasons = seasons.filter(row => !row.deleted_at);
  const seasonEpisodes = await Promise.all(activeSeasons.map(row => row.id === season.id
    ? episodes : catalogList<CatalogEpisode>('/seasons/' + row.id + '/episodes', token)));
  return { id: episode.id, counts: {
    seasons: activeSeasons.length, episodes: seasonEpisodes.flat().filter(row => !row.deleted_at).length,
  } };
}

export async function prepareSeriesEpisode(id: string, target: EpisodeTarget, access: FormInput['access'], runtime: number | null) {
  try {
    return { result: await saveSeriesEpisode(id, target, access, runtime), error: null };
  } catch (error) {
    return { result: null, error: error instanceof Error ? error.message : 'فصل و قسمت ذخیره نشد.' };
  }
}

const publicationErrors = new Map([
  ['Homepage section capacity reached.', 'ظرفیت بخش انتخاب‌شده در صفحه اصلی تکمیل است.'],
  ['Collection capacity reached.', 'ظرفیت کالکشن انتخاب‌شده تکمیل است.'],
  ['Collection is unavailable for publication.', 'کالکشن انتخاب‌شده برای انتشار در دسترس نیست.'],
  ['Content has already been submitted.', 'محتوا قبلاً ثبت شده است.'],
  ['Homepage publication requires an original release date.', 'تاریخ دقیق انتشار را وارد کنید.'],
  ['Series episode has no completed video upload.', 'بارگذاری ویدیوی قسمت هنوز کامل نشده است.'],
  ['Coming Soon requires unpublished episodes.', 'قسمت‌های سریال برای نمایش در بخش به‌زودی باید پیش‌نویس باشند.'],
]);

export async function publishContent(id: string, publication: PublicationChoice) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) return { error: 'برای ثبت محتوا دوباره وارد پنل شوید.', uncertain: false };
  if (!isId(id)) return { error: 'شناسه محتوا معتبر نیست.', uncertain: false };
  const response = await request('/items/' + id + '/publication', token, 'POST', publication);
  if (!response || response.status >= 500) {
    return { error: 'نتیجه ثبت محتوا مشخص نیست. برای بررسی دوباره تلاش کنید.', uncertain: true };
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = publicationErrors.get(body?.error) ?? (response.status === 401
      ? 'برای ثبت محتوا دوباره وارد پنل شوید.' : 'ثبت محتوا تأیید نشد.');
    return { error, uncertain: false };
  }
  revalidatePath('/catalogs');
  revalidatePath('/homepage');
  return { error: null, uncertain: false };
}
