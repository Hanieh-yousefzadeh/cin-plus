import type { PlayerContext } from './series-player-data';

export const playerProxy = '/api/viewer/movie-details';
const editions = ['persian_dubbed', 'original_fa_burned'];
type Source = { url: string; format: 'mp4' | 'hls'; edition?: string; watch?: { id: string; url: string } };
export type Quality = { label: number; level: number; url?: string };
export function preferredRendition(options: Quality[], height: PlayerContext['defaultQuality']) {
  return options.find(option => option.label === height);
}
export type Delivery = { source: Source; issue?: never; error?: never } | {
  source?: never; issue: 'missing' | 'invalid' | 'unreachable' | 'sign-in' | 'subscription'; error: string;
};
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const mediaId = new RegExp(`^${uuid}$`);
const hlsPath = new RegExp(`^/media/${uuid}/editions/${uuid}/releases/${uuid}/hls/master\\.m3u8$`);
const missingVideo = { issue: 'missing', error: 'نسخه‌ای برای تماشای آنلاین در دسترس نیست.' } as const;
const invalidVideo = { issue: 'invalid', error: 'نشانی یا قالب ویدیو معتبر نیست.' } as const;
export const unreachable = { issue: 'unreachable', error: 'دریافت اطلاعات پخش ممکن نشد. دوباره تلاش کنید.' } as const;

export async function loadSource(context: PlayerContext, edition: string | undefined, signal: AbortSignal): Promise<Delivery> {
  if (!mediaId.test(context.id)) return invalidVideo;
  if (context.trailer) {
    const url = playerProxy + '/catalog/items/' + context.id + '/trailer';
    const response = await fetch(url, { signal, cache: 'no-store', headers: { Range: 'bytes=0-0' } });
    const format = response.headers.get('content-type')?.split(';')[0].trim();
    await response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 410) return { issue: 'missing', error: 'تریلر در دسترس نیست.' };
    if (!response.ok) return unreachable;
    return format === 'video/mp4' ? { source: { url, format: 'mp4' } } : invalidVideo;
  }
  const response = await fetch(playerProxy + '/media/' + context.id, { signal, cache: 'no-store' });
  if (response.status === 401) return { issue: 'sign-in', error: 'برای تماشای آنلاین وارد حساب شوید.' };
  if (response.status === 403) return { issue: 'subscription', error: 'پخش این محتوا به اشتراک فعال نیاز دارد.' };
  if (response.status === 404 || response.status === 410) return missingVideo;
  if (!response.ok) return unreachable;
  const data: unknown = await response.json().catch(() => null);
  if (!data || typeof data !== 'object' || !('editions' in data) || !Array.isArray(data.editions)) return invalidVideo;

  const candidates: unknown[] = data.editions;
  let invalid = false;
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || !('edition' in candidate) || typeof candidate.edition !== 'string') {
      invalid = true;
      continue;
    }
    if (!editions.includes(candidate.edition) || (edition && candidate.edition !== edition)) continue;
    if ('masterUrl' in candidate && candidate.masterUrl === null) continue;
    if (!('masterUrl' in candidate) || typeof candidate.masterUrl !== 'string'
      || !candidate.masterUrl.startsWith('/media/' + context.id + '/') || !hlsPath.test(candidate.masterUrl)) {
      invalid = true;
      continue;
    }
    const url = playerProxy + candidate.masterUrl;
    const activity = url.replace(/\/hls\/master\.m3u8$/, '/activity/watch');
    const watch = await fetch(activity, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]) })
      .then(async response => {
        if (!response.ok) return;
        const { id } = await response.json();
        if (typeof id === 'string' && mediaId.test(id)) return { id, url: activity };
      })
      .catch(() => undefined);
    return { source: {
      url: watch ? url + '?watch=' + encodeURIComponent(watch.id) : url,
      format: 'hls', edition: candidate.edition, watch,
    } };
  }
  return invalid ? invalidVideo : missingVideo;
}
