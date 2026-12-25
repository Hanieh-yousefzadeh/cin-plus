import { apiUrl } from '../../../../../features/homepage/api';

export async function GET(_request: Request, { params }: { params: Promise<{ slot: string }> }) {
  const { slot } = await params;
  if (!['banner', 'introduction', 'features'].includes(slot)) return new Response(null, { status: 404 });
  try {
    const upstream = await fetch(apiUrl('/pages/about/assets/' + slot), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!upstream.ok) return new Response(null, { status: upstream.status });
    if (upstream.headers.get('content-type')?.split(';')[0] !== 'image/svg+xml') return new Response(null, { status: 502 });
    return new Response(upstream.body, { headers: {
      'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src data:; sandbox",
    } });
  } catch { return new Response(null, { status: 502 }); }
}
