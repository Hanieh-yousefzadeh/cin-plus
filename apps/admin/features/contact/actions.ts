'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { adminSessionCookie, apiRequest, bearer, type ContactContent, type ContactSlot } from '../../lib/server/api';

async function write(path: string, method: 'PUT' | 'PATCH', type: string, body: BodyInit) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const response = await apiRequest(path, {
    method, headers: { ...bearer(token), 'Content-Type': type }, body,
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (response && [400, 413, 415].includes(response.status)) return 'اطلاعات یا فایل واردشده معتبر نیست.';
  if (!response?.ok) return 'ثبت تغییرات تأیید نشد.';
  revalidatePath('/about');
  return null;
}

export async function saveContact(content: ContactContent) {
  return write('/admin/pages/contact', 'PATCH', 'application/json', JSON.stringify(content));
}

export async function uploadContactAsset(slot: ContactSlot, data: FormData) {
  if (slot !== 'banner' && slot !== 'mascot') return 'جایگاه تصویر معتبر نیست.';
  const file = data.get('asset');
  if (!(file instanceof File) || !/\.svg$/i.test(file.name) || !file.size || file.size > 3 * 1024 * 1024) {
    return 'یک فایل SVG با حجم حداکثر ۳ مگابایت انتخاب کنید.';
  }
  return write('/admin/pages/contact/assets/' + slot, 'PUT', 'image/svg+xml', new Blob([await file.arrayBuffer()]));
}
