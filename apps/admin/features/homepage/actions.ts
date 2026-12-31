'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { validateBannerFile } from './collection-banner-settings';
import { adminSessionCookie, apiRequest, bearer, homepageArtwork, homepageCollectionBanner, isBillingId, loadAdminCatalog, loadAdminHomepage,
  loadHomepagePeople } from '../../lib/server/api';

async function session() {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  return token;
}

export async function findHomepageTitles(kind: 'movies' | 'series', query: string, page: number, allPages = false) {
  const token = await session();
  if (kind !== 'movies' && kind !== 'series' || typeof query !== 'string' || query.length > 250
    || !Number.isInteger(page) || page < 1 || page > 100000) return null;
  const filters = { q: query.trim(), genre: '', status: 'published' as const, page: allPages ? 1 : page };
  const result = await loadAdminCatalog(token, kind, filters);
  if (result.status === 'expired') redirect('/login');
  if (result.status !== 'ready') return null;
  const items = new Map(result.page.items.map(item => [item.id, item]));
  if (allPages) {
    for (let nextPage = 2; nextPage <= result.page.pageCount; nextPage++) {
      const next = await loadAdminCatalog(token, kind, { ...filters, page: nextPage });
      if (next.status === 'expired') redirect('/login');
      if (next.status !== 'ready') return null;
      if (next.page.page !== nextPage) break;
      for (const item of next.page.items) items.set(item.id, item);
    }
  }
  return {
    items: [...items.values()].map(item => ({ ...item, backdrop: homepageArtwork('backdrop', item.id) })),
    pageCount: result.page.pageCount, page: result.page.page,
  };
}

export async function loadHomepageTitleDetails(id: string) {
  const token = await session();
  if (!isBillingId(id)) return null;
  try {
    const response = await apiRequest('/admin/catalog/items/' + id, { headers: bearer(token) });
    if (!response.ok) return null;
    const item: { synopsis?: unknown; imdb_score?: unknown } = await response.json();
    return {
      synopsis: typeof item.synopsis === 'string' ? item.synopsis : null,
      rating: typeof item.imdb_score === 'number' ? item.imdb_score : null,
    };
  } catch {
    return null;
  }
}

export async function saveHomepagePlacement(section: 'slider' | 'recommendations' | 'stars', ids: string[], baseline: string[]) {
  const token = await session();
  if (!['slider', 'recommendations', 'stars'].includes(section) || !Array.isArray(ids) || ids.length > 24
    || !ids.every(isBillingId) || new Set(ids).size !== ids.length
    || !Array.isArray(baseline) || baseline.length > 24 || !baseline.every(isBillingId)) return 'انتخاب محتوا معتبر نیست.';

  const current = await loadAdminHomepage(token);
  if (current.status === 'expired') redirect('/login');
  if (current.status !== 'ready') return 'بررسی تنظیمات فعلی ممکن نشد.';
  if (JSON.stringify(current.data[section]) !== JSON.stringify(baseline)) return 'فهرست تغییر کرده است. صفحه را تازه کنید.';
  const response = await apiRequest('/admin/homepage/' + section, {
    method: 'PUT', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (!response?.ok) return 'ذخیره تأیید نشد. پیش از تلاش دوباره صفحه را تازه کنید.';
  revalidatePath('/homepage');
  return null;
}

export async function findHomepagePeople(query: string, offset: number) {
  const token = await session();
  if (typeof query !== 'string' || query.trim().length > 160 || !Number.isInteger(offset) || offset < 0 || offset > 100000) return null;
  const result = await loadHomepagePeople(token, query.trim(), offset);
  if (result.status === 'expired') redirect('/login');
  if (result.status !== 'ready') return null;
  return { total: result.data.total, people: result.data.people.map(person => ({
    id: person.id, name: person.displayName, image: person.imageKey ? homepageArtwork('person', person.id) : undefined,
  })) };
}

export async function uploadHomepageCollectionBanner(id: string, form: FormData): Promise<{ error: string } | { image: string }> {
  const token = await session();
  if (!isBillingId(id)) return { error: 'مجموعه معتبر نیست.' };
  const file = form.get('banner');
  if (!(file instanceof File) || validateBannerFile(file)) {
    return { error: 'یک تصویر JPEG، PNG یا WebP با حجم حداکثر ۵ مگابایت انتخاب کنید.' };
  }
  const response = await apiRequest('/admin/catalog/collections/' + id + '/banner', {
    method: 'PUT', headers: { ...bearer(token), 'Content-Type': file.type }, body: file,
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (response?.status === 404) return { error: 'مجموعه یافت نشد.' };
  if (response && [400, 413, 415].includes(response.status)) return { error: 'فایل تصویر معتبر نیست.' };
  if (!response?.ok) return { error: 'ذخیرهٔ تصویر تأیید نشد. پیش از تلاش دوباره صفحه را تازه کنید.' };
  revalidatePath('/homepage');
  return { image: homepageCollectionBanner(id) };
}

export async function setHomepageCollectionBannerVisibility(id: string, revision: number, visible: boolean) {
  const token = await session();
  if (!isBillingId(id) || !Number.isInteger(revision) || revision < 0 || revision > 2147483647 || typeof visible !== 'boolean') {
    return { error: 'اطلاعات بنر معتبر نیست.' };
  }
  const response = await apiRequest('/admin/catalog/collections/' + id, {
    method: 'PATCH', headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, homepageBannerVisible: visible }),
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (response?.status === 409) return { error: 'مجموعه تغییر کرده است. صفحه را تازه کنید و دوباره تلاش کنید.' };
  if (!response?.ok) return { error: 'تغییر وضعیت بنر ذخیره نشد.' };
  revalidatePath('/homepage');
  return { error: null };
}
