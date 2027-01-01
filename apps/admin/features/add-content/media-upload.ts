import { isId } from './content-input';
import type { PlaybackQuality } from '../../../../shared/playback-settings';

export type AssetSlot = 'poster' | 'backdrop' | 'trailer';
export type FileSlot = AssetSlot | 'video' | 'subtitle';
export type Files = Partial<Record<FileSlot, File>>;
export type VideoEdition = 'persian_dubbed' | 'original_fa_burned';
export type UploadState = { id: string };

const imageTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

export function fileError(slot: FileSlot, file: File) {
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!file.size) return 'فایل انتخاب‌شده خالی است.';
  if (slot === 'video') return /^(mp4|mkv)$/.test(extension) ? null : 'برای ویدیو فایل MP4 یا MKV انتخاب کنید.';
  if (slot === 'subtitle') return extension === 'srt' ? null : 'زیرنویس باید فایل SRT باشد.';
  if (slot === 'trailer') {
    if (extension !== 'mp4') return 'تریلر باید فایل MP4 باشد.';
    return file.size > 128_000_000 ? 'حجم تریلر باید حداکثر ۱۲۸ مگابایت باشد.' : null;
  }
  if (!Object.hasOwn(imageTypes, extension)) return 'تصویر باید JPG، PNG یا WebP باشد.';
  return file.size > 5_000_000 ? 'حجم تصویر باید حداکثر ۵ مگابایت باشد.' : null;
}

function endpoint(slot: string, id: string) {
  return '/api/admin/add-content/' + slot + '/' + id;
}

async function send(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401) throw new Error('نشست مدیریت پایان یافته است.');
  if (response.status === 413) throw new Error('حجم فایل بیش از حد مجاز است.');
  if ([400, 415, 422].includes(response.status)) throw new Error('سرویس، فایل یا اطلاعات آن را نپذیرفت.');
  if (!response.ok) throw new Error('درخواست بارگذاری تأیید نشد. دوباره تلاش کنید.');
  return response;
}

export async function uploadAsset(slot: AssetSlot, id: string, file: File) {
  const invalid = fileError(slot, file);
  if (invalid) throw new Error(invalid);
  const extension = file.name.split('.').at(-1)?.toLowerCase() as keyof typeof imageTypes;
  await send(endpoint(slot, id), {
    method: 'PUT', headers: { 'Content-Type': slot === 'trailer' ? 'video/mp4' : imageTypes[extension] }, body: file,
  });
}

type MediaSession = { id: string; partBytes: number; status?: string; sizeBytes?: string; expiresAt?: string; acceptedParts?: number[]; sourceId?: string };

function validMediaSession(session: MediaSession) {
  return typeof session.id === 'string' && isId(session.id) && Number.isSafeInteger(session.partBytes) &&
    session.partBytes > 0 && session.partBytes <= 128 * 1024 * 1024;
}

export async function uploadMedia(id: string, file: File, edition: VideoEdition | 'subtitle', subtitleSourceId: string | undefined,
  previous: UploadState | undefined, keepSession: (value: UploadState) => void, progress: (percent: number) => void,
  resolutions?: PlaybackQuality[]) {
  const invalid = fileError(edition === 'subtitle' ? 'subtitle' : 'video', file);
  if (invalid) throw new Error(invalid);
  const root = endpoint('media', id);
  let session: MediaSession | undefined;
  if (previous) {
    const existing = await fetch(root + '/' + previous.id, { credentials: 'same-origin', cache: 'no-store' });
    if (existing.ok) {
      const current: MediaSession = await existing.json();
      if (current.status === 'completed' && current.sizeBytes === String(file.size) &&
        typeof current.sourceId === 'string' && isId(current.sourceId)) return current.sourceId;
      if (current.status === 'open' && current.sizeBytes === String(file.size) &&
        Date.parse(current.expiresAt ?? '') > Date.now()) session = current;
    } else if (existing.status !== 404) {
      throw new Error('وضعیت بارگذاری قبلی دریافت نشد. دوباره تلاش کنید.');
    }
  }
  if (!session) {
    const initialized = await send(root, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sizeBytes: String(file.size), edition, subtitleSourceId, resolutions }),
    });
    session = await initialized.json();
  }
  if (!session || !validMediaSession(session)) throw new Error('نشست بارگذاری معتبر نیست.');
  keepSession({ id: session.id });
  const path = root + '/' + session.id;
  const accepted = new Set(session.acceptedParts);
  for (let start = 0, part = 1; start < file.size; start += session.partBytes, part++) {
    const end = Math.min(start + session.partBytes, file.size);
    if (!accepted.has(part)) await send(path + '/parts/' + part, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(start, end),
    });
    progress(Math.round(100 * end / file.size));
  }
  const completed = await send(path + '/complete', { method: 'POST' });
  const { sourceId } = await completed.json();
  if (typeof sourceId !== 'string' || !isId(sourceId)) throw new Error('ثبت فایل تأیید نشد.');
  return sourceId;
}
