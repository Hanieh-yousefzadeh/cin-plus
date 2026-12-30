'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { adminSessionCookie, apiRequest, bearer, type AboutContent, type AboutSlot } from '../../lib/server/api';

async function write(path: string, method: 'PATCH' | 'PUT', type: string, body: BodyInit) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const response = await apiRequest(path, {
    method, headers: { ...bearer(token), 'Content-Type': type }, body,
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (response?.status === 400 || response?.status === 413 || response?.status === 415) {
    return 'محتوا یا فایل با محدودیت‌های صفحهٔ درباره ما سازگار نیست.';
  }
  if (!response?.ok) return 'ثبت تغییرات تأیید نشد. پیش از تلاش دوباره صفحه را تازه کنید.';
  revalidatePath('/about');
  return null;
}

export async function saveAbout(content: AboutContent) {
  return write('/admin/pages/about', 'PATCH', 'application/json', JSON.stringify({ content }));
}

export async function uploadAboutAsset(slot: AboutSlot, form: FormData) {
  if (slot !== 'banner' && slot !== 'introduction' && slot !== 'features') return 'جایگاه تصویر نامعتبر است.';
  const file = form.get('asset');
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.svg') || !file.size || file.size > 3 * 1024 * 1024) {
    return 'یک فایل SVG با حجم حداکثر ۳ مگابایت انتخاب کنید.';
  }
  return write('/admin/pages/about/assets/' + slot, 'PUT', 'image/svg+xml', new Blob([await file.arrayBuffer()]));
}
