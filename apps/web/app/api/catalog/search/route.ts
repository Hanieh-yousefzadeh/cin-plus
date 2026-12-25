import { NextResponse, type NextRequest } from 'next/server';
import { apiUrl } from '../../../../features/homepage/api';

const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const q = params.get('q')?.trim() ?? '';
  if (params.getAll('q').length !== 1 || [...params.keys()].some(key => key !== 'q')
    || q.length > 80 || q.split(/\s+/u).length > 8 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(q)) {
    return NextResponse.json({ error: 'Invalid query' }, { status: 400, headers });
  }
  if ([...q].length < 2) return NextResponse.json({ items: [] }, { headers });
  const target = apiUrl('/catalog/search');
  target.search = new URLSearchParams({ q, scope: 'global' }).toString();
  try {
    const response = await fetch(target, { cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3500)]) });
    if (!response.ok) return NextResponse.json({ error: 'Search unavailable' }, { status: response.status, headers });
    return NextResponse.json(await response.json(), { headers });
  } catch {
    return NextResponse.json({ error: 'Search unavailable' }, { status: 502, headers });
  }
}
