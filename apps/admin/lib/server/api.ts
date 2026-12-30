import 'server-only';
import type { PlanIconKey } from '../../../../shared/subscription-plan-icon';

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

export function isBillingId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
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
  status: 'pending' | 'cancelled' | 'expired' | 'paid_pending_activation' | 'completed' | 'refunded';
  user: { deleted: true } | { deleted: false; username: string };
};
type OrderPage = { items: FinancialOrder[]; nextCursor: string | null };

async function loadBillingData<T>(token: string, path: string) {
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
  return loadBillingData<BillingPlan[]>(token, '/admin/subscription-plans');
}

export function loadFinancialOrders(token: string, cursor?: string) {
  const params = new URLSearchParams({ limit: '25' });
  if (cursor) params.set('cursor', cursor);
  return loadBillingData<OrderPage>(token, '/admin/finance/orders?' + params);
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
