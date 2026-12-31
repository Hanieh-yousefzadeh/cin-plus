import { apiUrl } from '../../../../features/homepage/api';

type Context = { params: Promise<{ kind: string; id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { kind, id } = await params;
  if ((kind !== 'items' && kind !== 'people' && kind !== 'seasons' && kind !== 'backdrops' && kind !== 'collections')
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
    return new Response(null, { status: 404 });
  }

  try {
    const path = kind === 'backdrops' ? '/catalog/items/' + id + '/backdrop'
      : '/catalog/' + kind + '/' + id + (kind === 'collections' ? '/banner' : '/image');
    const upstream = await fetch(apiUrl(path), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const type = upstream.headers.get('content-type')?.split(';')[0] ?? '';
    if (!upstream.ok || !['image/png', 'image/jpeg', 'image/webp', 'image/avif'].includes(type)) {
      await upstream.body?.cancel();
      return new Response(null, { status: 404 });
    }
    return new Response(upstream.body, {
      headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
