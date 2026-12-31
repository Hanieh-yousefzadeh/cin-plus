import 'server-only';
import type { PlanIconKey } from '../../../../shared/subscription-plan-icon';
import type { PaymentStatus } from '../../features/billing/payment-filters';
export { isBillingId } from '../../features/billing/payment-filters';

export const adminSessionCookie = 'cin_admin_session';

function apiUrl(path: string) {
  const origin = new URL(process.env.CIN_API_BASE_URL ?? 'http://127.0.0.1:3000');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/') {
    throw new Error('CIN_API_BASE_URL must be an HTTP(S) origin.');
  }
  return new URL(path, origin);
}

export async function apiRequest(path: string, init: RequestInit = {}) {
  return fetch(apiUrl(path), {
    ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
  });
}

export function bearer(token: string) {
  return { Authorization: 'Bearer ' + token };
}

export async function sessionStatus(token: string) {
  try {
    const response = await apiRequest('/admin/users?limit=1', { headers: bearer(token) });
    if (response.status === 401) return 'expired';
    return response.ok ? 'active' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export async function loadDashboard(token: string, range: string, month: string) {
  try {
    const params = new URLSearchParams({ range, month });
    const response = await apiRequest('/admin/dashboard?' + params, { headers: bearer(token) });
    if (response.status === 401) return { status: 'expired' } as const;
    if (!response.ok) return { status: 'unavailable' } as const;
    const data: DashboardSnapshot = await response.json();
    const snapshot = {
      ...data,
      mostLiked: data.mostLiked.map(({ posterPath, ...row }) => ({
        ...row,
        posterUrl: posterPath === `/catalog/items/${row.id}/image` ? apiUrl(posterPath).href : null,
      })),
    };
    return { status: 'ready', snapshot } as const;
  } catch {
    return { status: 'unavailable' } as const;
  }
}

export type AdminCatalogKind = 'movies' | 'series';
export type AdminCatalogFilters = { status: 'published' | 'draft'; page: number; q: string; genre: string };
type Genre = { id: string; name: string };
export type AdminCatalogPage = {
  admin: { username: string };
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  genres: Genre[];
  items: { id: string; kind: 'movie' | 'series'; title: string; year: number | null;
    genres: Genre[]; qualities: number[]; hasPoster: boolean; seriesCounts?: { seasons: number; episodes: number } }[];
};
export type AdminDraftKind = AdminCatalogKind | 'all';

export async function loadAdminCatalog(token: string, kind: AdminDraftKind, filters: AdminCatalogFilters) {
  try {
    const params = new URLSearchParams({ kind: kind === 'movies' ? 'movie' : kind,
      status: filters.status, page: String(filters.page) });
    if (filters.q) params.set('q', filters.q);
    if (filters.genre) params.set('genre', filters.genre);
    const response = await apiRequest('/admin/catalog/listing?' + params, { headers: bearer(token) });
    if (response.status === 401) return { status: 'expired' } as const;
    if (!response.ok) return { status: 'unavailable' } as const;
    const page: AdminCatalogPage = await response.json();
    return { status: 'ready', page } as const;
  } catch {
    return { status: 'unavailable' } as const;
  }
}

export type PlanTerm = 'one_month' | 'three_months' | 'one_year';
export type BillingPlan = {
  id: string; name: string; term: PlanTerm; priceToman: string; isActive: boolean;
  discountPriceToman?: string; features?: string[]; badge?: string; icon?: PlanIconKey; iconSvg?: string;
};
export type FinancialOrder = {
  id: string;
  plan_name_snapshot: string;
  amount_snapshot: string;
  unit_snapshot: string;
  created_at: string;
  status: PaymentStatus;
  user: { deleted: true } | { deleted: false; username: string };
};
export type OrderPage = { items: FinancialOrder[]; page: number; pageCount: number; pageSize: number; total: number };

async function loadAdminData<T>(token: string, path: string) {
  try {
    const response = await apiRequest(path, { headers: bearer(token) });
    if (response.status === 401) return { status: 'expired' } as const;
    if (!response.ok) return { status: 'unavailable' } as const;
    const data: T = await response.json();
    return { status: 'ready', data } as const;
  } catch {
    return { status: 'unavailable' } as const;
  }
}

export function loadBillingPlans(token: string) {
  return loadAdminData<BillingPlan[]>(token, '/admin/subscription-plans');
}

export type HomepageCard = { id: string; title: string; kind: 'movie' | 'series' | 'episode';
  imageKey: string | null; genres?: string[] };
type HomepageSection = { id: string; title: string; itemIds: string[] };
export type HomepageCollection = { id: string; slug: string; title: string; publishedAt: string | null; bannerKey: string | null;
  revision: number; homepageBannerVisible: boolean };

export function loadAdminHomepage(token: string) {
  return loadAdminData<{ slider: string[]; recommendations: string[]; sections: HomepageSection[];
    stars: string[]; comingSoon: string[] }>(token, '/admin/homepage');
}

export function loadHomepagePreview(token: string) {
  return loadAdminData<{ slider: HomepageCard[]; recommendations: HomepageCard[];
    sections: { id: string; title: string; items: HomepageCard[] }[];
    stars: { id: string; firstName: string; lastName: string; homepageDisplayName?: string | null; imageKey: string | null }[];
    comingSoon: HomepageCard[] }>(token, '/homepage');
}

export function loadHomepageCollections(token: string) {
  return loadAdminData<{ collections: HomepageCollection[] }>(token, '/admin/catalog/collections');
}

export function homepageArtwork(kind: 'item' | 'person' | 'backdrop', id: string) {
  return apiUrl('/catalog/' + (kind === 'person' ? 'people/' : 'items/') + id + (kind === 'backdrop' ? '/backdrop' : '/image')).href;
}

export function homepageCollectionBanner(id: string) {
  return apiUrl('/catalog/collections/' + id + '/banner').href;
}

export function loadHomepagePeople(token: string, q: string, offset: number) {
  const params = new URLSearchParams({ q, limit: '24', offset: String(offset) });
  return loadAdminData<{ people: { id: string; displayName: string; imageKey: string | null }[]; total: number }>(
    token, '/catalog/people?' + params,
  );
}

export type AboutSlot = 'banner' | 'introduction' | 'features';
export type AboutFeature = { icon: 'devices' | 'speed' | 'quality'; title: string; description: string };
export type AboutContent = {
  order: AboutSlot[];
  introduction: { heading: string; body: string };
  features: { heading: string; items: AboutFeature[] };
};

export function loadAdminAbout(token: string) {
  return loadAdminData<{ body: string; content?: AboutContent; assets?: AboutSlot[]; lastEditedAt?: string | null }>(
    token, '/admin/pages/about',
  );
}

export type ContactSlot = 'banner' | 'mascot';
export type ContactContent = { body: string; phone: string | null; email: string | null; address: string | null;
  socialLinks: { label: string; url: string }[] };

export function loadAdminContact(token: string) {
  return loadAdminData<ContactContent & { assets?: ContactSlot[]; lastEditedAt: string | null }>(token, '/admin/pages/contact');
}

export function contactAssetUrl(slot: ContactSlot) {
  return apiUrl('/pages/contact/assets/' + slot).href;
}

export function aboutAssetUrl(slot: AboutSlot) {
  return apiUrl('/pages/about/assets/' + slot).href;
}

export function loadFinancialOrders(token: string, params: URLSearchParams) {
  return loadAdminData<OrderPage>(token, '/admin/finance/orders?' + params);
}

type FeedbackBase = { id: string; created_at: string };
type FeedbackRequest = FeedbackBase & {
  normalized_title: string; kind: 'movie' | 'series'; year: number | null;
  status: 'pending' | 'accepted' | 'rejected'; requestCount: number;
};
type FeedbackReview = FeedbackBase & {
  body: string; account_id: string; catalog_item_id: string; deleted_at: string | null;
  moderation_status: 'pending' | 'approved' | 'rejected';
  profilePhotoUrl?: string | null;
  phoneNumber?: string | null;
  releaseDate?: string | null;
};

export type FeedbackItem = FeedbackRequest | FeedbackReview;

export function feedbackPhotoUrl(value: string | null | undefined) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = apiUrl(value.trim());
    return url.origin === apiUrl('/').origin && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function loadFeedback(token: string, tab: 'requests' | 'reviews', params: URLSearchParams) {
  const path = tab === 'requests' ? '/admin/content-requests' : '/admin/comments';
  return loadAdminData<{ items: FeedbackItem[]; page: number; pageCount: number }>(token, path + '?' + params);
}

type DashboardSnapshot = {
  admin: { username: string };
  metrics: { siteVisits: number | null; activeSubscriptions: number; expiredSubscriptions: number;
    newMembers: number; publishedTitles: number };
  growth: { points: { date: string; registrations: number }[]; visits: null };
  revenue: { grossToman: string; netToman: string; previousNetToman: string;
    topPlan: { name: string; share: number } | null };
  mostLiked: { id: string; title: string; kind: 'movie' | 'series'; posterPath: string | null;
    genres: string[]; likes: number; views: number | null }[];
};
