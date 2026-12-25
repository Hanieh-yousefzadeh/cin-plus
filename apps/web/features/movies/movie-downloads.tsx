import { Icon } from '@iconify/react';
import type { Edition } from './movie-detail-view';

import { useState, type MouseEvent } from 'react';

const api = '/api/viewer/movie-details';
const action = 'min-h-10 rounded-md px-4 py-2 text-center text-[14px]/5 font-medium focus-visible:outline-[#a879ee]';
export type MediaGate = 'sign-in' | 'subscription' | null;

type SavePicker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<{
    write(chunk: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
}>;

function DownloadLink({ download, className }: { download: Edition['downloads'][number]; className: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const url = api + download.url;
  async function save(event: MouseEvent<HTMLAnchorElement>) {
    const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    if (!picker || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const file = await picker.call(window, { suggestedName: 'video.mp4' });
      const response = await fetch(url, { headers: { 'X-CIN-Verified-Download': '1' } });
      if (response.status !== 200 || !response.body) throw new Error('Full download required.');
      const activity = response.headers.get('X-CIN-Download-Activity');
      const reader = response.body.getReader();
      let bytes = BigInt(0);
      try {
        const writer = await file.createWritable();
        try {
          const expected = BigInt(download.sizeBytes);
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += BigInt(value.byteLength);
            if (bytes > expected) throw new Error('Download size exceeded.');
            await writer.write(value);
          }
          if (bytes !== expected) throw new Error('Incomplete download.');
          await writer.close();
        } catch (failure) {
          await writer.abort().catch(() => {});
          throw failure;
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (activity) {
        const completionUrl = url.replace(/\/downloads\/.*$/, '/activity/download');
        for (const delay of [0, 250, 1000, 3000]) {
          if (delay) await new Promise(resolve => setTimeout(resolve, delay));
          const result = await fetch(completionUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: activity, amount: String(bytes) }), signal: AbortSignal.timeout(5000),
          }).catch(() => null);
          if (result && result.status !== 429 && result.status < 500) break;
        }
      }
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(true);
    } finally { setBusy(false); }
  }
  return <><a className={className} href={url} onClick={save} aria-busy={busy}>دانلود مستقیم</a>
    {error && <p role="alert" className="col-span-full row-start-2 text-sm">ذخیرهٔ فایل انجام نشد.</p>}</>;
}

function DownloadRow({ download, masterUrl, openPlayer, openSignIn, subscription, dubbed = false, gate = null, episode = false }: {
  download?: Edition['downloads'][number]; masterUrl?: string | null; openPlayer: (url: string) => void;
  openSignIn?: () => void; subscription: boolean; dubbed?: boolean; gate?: MediaGate; episode?: boolean;
}) {
  const deliveryAction = action + ' inline-grid cursor-pointer place-items-center shadow-[inset_0_1px_4px_#ffffff25] motion-safe:transition-transform motion-safe:hover:scale-[0.96]'
    + (dubbed ? ' bg-[#9556AA]' : subscription ? ' bg-[#8d48a5]' : ' bg-[#253683]');
  const bytes = download ? Number(download.sizeBytes) : NaN;
  const size = !Number.isFinite(bytes) ? '—' : bytes >= 1_000_000_000
    ? `${(bytes / 1_000_000_000).toFixed(2)} GB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

  return <div className="grid min-h-18 gap-3 rounded-xl border border-white/25 bg-linear-to-b from-[#242424] via-[#191919] to-[#221a2f] px-4 py-3 shadow-[inset_0_2px_4px_#ffffff24,inset_0_-4px_6px_#7143b985] md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
    {(!episode || download) && <dl className="western-digits flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px]/5 lg:gap-x-10">
      <div className="flex items-center gap-3"><dt>کیفیت :</dt><dd dir="ltr">{download ? `${download.quality}p` : '—'}</dd></div>
      <div className="flex items-center gap-3"><dt>حجم :</dt><dd dir="ltr">{size}</dd></div>
    </dl>}
    {gate ? <div className="flex flex-wrap items-center gap-3 text-sm sm:gap-x-4">
      {gate === 'sign-in' ? <>
        <span>برای دانلود</span>
        <button type="button" onClick={openSignIn} className={action + ' inline-flex cursor-pointer items-center gap-2 bg-[#111114]'}>
          <Icon icon="lucide:log-in" className="size-5" aria-hidden="true" />ورود به پنل کاربری
        </button>
        <span>یا</span>
        <button type="button" disabled title="عضویت در دسترس نیست" className={action + ' inline-flex items-center gap-2 bg-[#43296a]'}>
          <Icon icon="lucide:user-round-plus" className="size-5" aria-hidden="true" />عضو شوید
        </button>
      </> : <>
        <span>برای دانلود باید اشتراک تهیه کنید</span>
        <button type="button" disabled title="خرید اشتراک در دسترس نیست" className={action + ' inline-flex items-center gap-2 bg-[#5304a8]'}>
          <Icon icon="lucide:badge-dollar-sign" className="size-5" aria-hidden="true" />خرید اشتراک
        </button>
      </>}
    </div> : <div className="grid grid-cols-2 gap-3 sm:gap-5">
      {download ? <DownloadLink className={deliveryAction} download={download} />
        : !episode && <button className={deliveryAction} type="button" aria-disabled="true">دانلود مستقیم</button>}
      {(!episode || masterUrl) && <button type="button" className={deliveryAction}
        aria-disabled={!masterUrl || undefined} onClick={masterUrl ? () => openPlayer(masterUrl) : undefined}>تماشای آنلاین</button>}
    </div>}
  </div>;
}

const editionGroups = [
  { kind: 'original_fa_burned', label: 'زیرنویس فارسی چسبیده', style: 'bg-[#1D2131] text-[#1D9FFF] rounded-lg  px-4 py-3' },
  { kind: 'persian_dubbed', label: 'دانلود با دوبله فارسی', style: 'bg-[#251E28] text-[#DF68FF] rounded-lg  px-4 py-3' },
] as const;

export function MovieDownloads({ editions, error, access, gate, openPlayer, openSignIn, episode = false }: {
  editions: Edition[] | null; error: boolean; openPlayer: (url: string) => void;
  access?: 'free' | 'subscription'; gate: MediaGate; openSignIn: () => void; episode?: boolean;
}) {
  const subscription = access === 'subscription';
  if ((subscription || episode) && gate) return <DownloadRow subscription gate={gate} episode={episode} openPlayer={openPlayer} openSignIn={openSignIn} />;
  return <div className="space-y-8 pb-2 sm:space-y-10">
    {(!editions?.length || error) && <p role={error ? 'alert' : 'status'} className="text-[14px]/5 text-white/70">
      {error || gate ? (episode ? 'دریافت نسخه‌های قسمت ممکن نشد.' : 'دریافت نسخه‌های فیلم ممکن نشد.')
        : !editions ? (episode ? 'در حال بررسی نسخه‌های قسمت…' : 'در حال بررسی نسخه‌های فیلم…')
        : 'نسخه‌ای برای پخش یا دانلود در دسترس نیست.'}
    </p>}
    {editionGroups.map(({ kind, label, style }) => {
      const edition = editions?.find(entry => entry.edition === kind);
      if (episode && !edition) return null;
      const downloads = edition?.downloads.toSorted((first, second) => second.quality - first.quality);
      const dubbed = kind === 'persian_dubbed';
      return <section key={kind} className="space-y-4 sm:space-y-5">
        <h3 className={'inline-block rounded-md px-3 py-1.5 text-[15px]/5 font-medium ' + style}>{label}</h3>
        {downloads?.length ? downloads.map(download => <DownloadRow key={download.quality} download={download}
          masterUrl={edition?.masterUrl} subscription={subscription} dubbed={dubbed} episode={episode} openPlayer={openPlayer} />)
          : <DownloadRow masterUrl={edition?.masterUrl} subscription={subscription} dubbed={dubbed} episode={episode} openPlayer={openPlayer} />}
      </section>;
    })}
  </div>;
}
