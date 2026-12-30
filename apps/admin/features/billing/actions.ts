'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSessionCookie, apiRequest, bearer, isBillingId } from '../../lib/server/api';

function toman(value: string) {
  return value.trim().replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632));
}

export async function savePlan(id: string | null, operation: 'save' | 'delete', form: FormData): Promise<string | null> {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');

  if ((id !== null && !isBillingId(id)) || (operation === 'delete' && !id)
    || (operation !== 'save' && operation !== 'delete')) {
    return 'درخواست تغییر پلن نامعتبر است.';
  }

  const name = form.get('name');
  const term = form.get('term');
  const price = form.get('priceToman');
  const discount = form.get('discountPriceToman');
  const badge = form.get('badge');
  const icon = form.get('iconFile');
  const features = form.get('features');
  let body: object | undefined;

  if (operation === 'save') {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 250
      || typeof term !== 'string' || !['one_month', 'three_months', 'one_year'].includes(term)
      || typeof price !== 'string') return 'نام، مدت و قیمت پلن را به‌درستی وارد کنید.';

    const digits = toman(price);
    if (!/^[0-9]{1,19}$/.test(digits) || BigInt(digits) < BigInt(1) || BigInt(digits) > BigInt('9223372036854775807')) {
      return 'قیمت را به‌صورت عدد صحیح و مثبت وارد کنید.';
    }

    const regular = BigInt(digits);
    const sale = typeof discount === 'string' ? toman(discount) : '';
    if (sale && (!/^[0-9]{1,19}$/.test(sale) || BigInt(sale) < BigInt(1) || BigInt(sale) >= regular)) {
      return 'قیمت تخفیفی باید عددی مثبت و کمتر از قیمت اصلی باشد.';
    }
    let iconSvg: string | undefined;
    if (icon instanceof File && icon.name) {
      if (!icon.name.toLowerCase().endsWith('.svg') || !icon.size || icon.size > 16 * 1024) {
        return 'یک فایل SVG با حجم حداکثر ۱۶ کیبی‌بایت انتخاب کنید.';
      }
      iconSvg = Buffer.from(await icon.arrayBuffer()).toString('base64');
    }
    body = {
      name: name.trim(), term, priceToman: regular.toString(),
      discountPriceToman: sale ? BigInt(sale).toString() : null,
      badge: typeof badge === 'string' ? badge.trim() || null : null,
      ...(iconSvg ? { iconSvg } : {}),
      features: typeof features === 'string' ? features.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [],
      isActive: form.get('active') === 'on',
    };
  }

  let response: Response;
  try {
    response = await apiRequest('/admin/subscription-plans' + (id ? '/' + id : ''), {
      method: operation === 'delete' ? 'DELETE' : id ? 'PATCH' : 'POST',
      headers: { ...bearer(token), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    return 'نتیجهٔ عملیات مشخص نیست. پیش از تلاش دوباره، فهرست پلن‌ها را تازه کنید.';
  }
  if (response.status === 401) redirect('/login');
  if (response.status === 400) return icon instanceof File && icon.name
    ? 'اطلاعات پلن یا محتوای فایل SVG نامعتبر است.' : 'اطلاعات پلن نامعتبر است.';
  if (response.status === 404) return 'این پلن در فهرست موجود نیست.';
  if (operation === 'delete' && response.status === 409) return 'برای این پلن سفارش ثبت شده است. برای توقف فروش، وضعیت آن را در ویرایش غیرفعال کنید.';
  if (!response.ok) return 'عملیات تأیید نشد. پیش از تلاش دوباره، فهرست را تازه کنید.';

  revalidatePath('/subscriptions');
  revalidatePath('/payments');
  return null;
}
