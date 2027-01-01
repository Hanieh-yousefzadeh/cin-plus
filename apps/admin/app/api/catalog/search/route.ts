import type { NextRequest } from 'next/server';
import { GET as homepageSearch } from '../../../../../web/app/api/catalog/search/route';
import { isId } from '../../../../features/add-content/content-input';
import { adminSessionCookie, apiRequest, sessionStatus } from '../../../../lib/server/api';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(request: NextRequest) {
  const token = request.cookies.get(adminSessionCookie)?.value;
  if (!token) return new Response(null, { headers, status: 401 });
  const session = await sessionStatus(token);
  if (session !== 'active') return new Response(null, { headers, status: session === 'expired' ? 401 : 503 });
  const params = request.nextUrl.searchParams;
  const portrait = params.get('portrait');
  if (portrait === null) return homepageSearch(request);
  if (!isId(portrait) || [...params].length !== 1) return new Response(null, { headers, status: 400 });

  const response = await apiRequest('/catalog/people/' + portrait + '/image').catch(() => null);
  const type = response?.headers.get('Content-Type') ?? '';
  if (!response?.ok || !/^image\/(jpeg|png|webp)$/i.test(type)) {
    await response?.body?.cancel();
    return new Response(null, { headers, status: response && !response.ok ? response.status : 502 });
  }
  return new Response(response.body, { headers: { ...headers, 'Content-Type': type } });
}
