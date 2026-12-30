'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { adminSessionCookie, apiRequest, bearer, isBillingId } from '../../lib/server/api';

export async function decideFeedback(kind: 'requests' | 'reviews', id: string, status: string): Promise<string | null> {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const valid = kind === 'requests' ? ['accepted', 'rejected'] : kind === 'reviews' ? ['approved', 'rejected'] : [];
  if (!isBillingId(id) || !valid.includes(status)) return 'درخواست نامعتبر است.';

  const path = kind === 'requests' ? '/admin/content-requests/' + id + '/status' : '/admin/comments/' + id + '/moderation';
  const response = await apiRequest(path, {
    method: 'PATCH',
    headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (response?.status === 409 || response?.status === 404) return 'این مورد دیگر قابل بررسی نیست. فهرست را تازه کنید.';
  if (!response?.ok) return 'نتیجهٔ عملیات مشخص نیست. پیش از تلاش دوباره فهرست را تازه کنید.';
  revalidatePath('/requests-and-comments');
  return null;
}
