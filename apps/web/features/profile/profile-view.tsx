'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import styles from './profile-motion.module.css';
import { SubscriptionPanel } from './subscription-panel';
import { RequestsPanel } from './requests-panel';
import { CommentsPanel } from './comments-panel';
import { SupportPanel } from './support-panel';
import { Artwork } from '../homepage/artwork';

const viewerApi = '/api/viewer/movie-details';
const actionStyle = 'cursor-pointer rounded-xl border-s-2 border-transparent disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bca3f5] motion-safe:transition-colors [&:not(:disabled):is(:hover,:focus-visible,:active,[aria-pressed=true])]:border-[#bca3f5] [&:not(:disabled):is(:hover,:focus-visible,:active,[aria-pressed=true])]:bg-linear-to-l [&:not(:disabled):is(:hover,:focus-visible,:active,[aria-pressed=true])]:from-[#332053] [&:not(:disabled):is(:hover,:focus-visible,:active,[aria-pressed=true])]:to-transparent';
type Favorites = { items: { id: string; kind: string; title: string }[]; nextCursor: string | null };
type ViewerState = { status: 'loading' | 'guest' | 'error' } | { status: 'ready'; favorites: Favorites };

const iconPaths = {
  profile: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2h16ZM12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  heart: 'M20.8 4.7a5.3 5.3 0 0 0-7.5 0L12 6l-1.3-1.3a5.3 5.3 0 0 0-7.5 7.5L12 21l8.8-8.8a5.3 5.3 0 0 0 0-7.5Z',
  crown: 'm2 8 4 4 6-7 6 7 4-4-3 12H5L2 8ZM5 17h14',
  request: 'M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6M3 12h13m-4-4 4 4-4 4',
  comment: 'M20.5 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.5-5.1a8.5 8.5 0 1 1 16-3.9ZM8 12h.01M12 12h.01M16 12h.01',
  support: 'M3 14v-2a9 9 0 0 1 18 0v2m-5 7h1a4 4 0 0 0 4-4v-3h-4v5h2M3 14h4v5H5a2 2 0 0 1-2-2v-3Z',
  logout: 'M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6m-2-8h12m-4-4 4 4-4 4',
  calendar: 'M16 2v4M8 2v4M3 10h18m0 1V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h7m8-3h-2v-2m5 2a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
  clock: 'M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  series: 'M15 10l5-3v10l-5-3M4 19h9a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2Z',
  movie: 'm10 8 5 4-5 4V8ZM5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z',
} as const;

type IconName = keyof typeof iconPaths;

function ProfileIcon({ name, className = 'size-5' }: { name: IconName; className?: string }) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={iconPaths[name]} />
  </svg>;
}

const sections = [
  ['علاقه‌مندی‌ها', 'heart'], ['اشتراک', 'crown'], ['درخواست‌ها', 'request'],
  ['دیدگاه‌ها', 'comment'], ['پشتیبانی', 'support'], ['خروج از حساب', 'logout'],
] as const;

const viewingStats = [
  ['روزهای عضویت', 'calendar'], ['ساعت تماشا', 'clock'],
  ['سریال دیده‌شده', 'series'], ['فیلم دیده‌شده', 'movie'],
] as const;

type Panel = 'profile' | Exclude<typeof sections[number][1], 'logout'>;

function ProfileMenu({ panel, signedIn, onSelect, onLogout }: {
  panel: Panel; signedIn: boolean; onSelect: (panel: Panel) => void; onLogout: () => void;
}) {
  const row = 'flex min-h-12 w-full items-center gap-2 rounded-xl px-3 text-start text-sm sm:gap-3 lg:min-h-14';
  return <aside aria-label="بخش‌های حساب کاربری" className={`min-w-0 ${styles.enter}`}>
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-1 lg:gap-3">
      <li>
        <button type="button" aria-pressed={panel === 'profile'} onClick={() => onSelect('profile')} className={`${row} ${actionStyle}`}>
          <ProfileIcon name="profile" /> پروفایل
        </button>
      </li>
      {sections.map(([label, icon]) => {
        const content = <><ProfileIcon name={icon} className="size-5 shrink-0" /> {label}</>;
        return <li key={icon}>
          {icon === 'logout' ? <button type="button" disabled={!signedIn} onClick={onLogout} aria-haspopup="dialog"
            className={`${row} ${actionStyle} disabled:text-white/55`}>{content}</button>
            : <button type="button" aria-pressed={panel === icon} onClick={() => onSelect(icon)}
              className={`${row} ${actionStyle}`}>{content}</button>}
        </li>;
      })}
    </ul>
  </aside>;
}

function ViewingStats() {
  return <section aria-labelledby="profile-stats">
    <h2 id="profile-stats" className="mb-5 text-lg font-bold">آمار تماشا</h2>
    <dl className={`grid grid-cols-2 gap-3 xl:grid-cols-4 ${styles.stats}`}>
      {viewingStats.map(([label, icon]) => <div key={icon} className="min-w-0 rounded-xl bg-linear-to-l from-[#753bb7] to-[#36859c] p-px">
        <div className="grid min-h-25 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 rounded-[11px] bg-linear-to-l from-[#251d32] to-[#1d2931] px-3 py-4 sm:px-5">
          <dt className="text-xs leading-5 text-white">{label}</dt>
          <ProfileIcon name={icon} className="size-5 text-[#a06bf0] sm:size-6" />
          <dd className="col-span-2 text-base text-white/75"><span aria-hidden="true">—</span><span className="sr-only">نامشخص</span></dd>
        </div>
      </div>)}
    </dl>
  </section>;
}

function SubscriptionSummary({ onSelect }: { onSelect: () => void }) {
  return <section aria-labelledby="profile-subscription" className={`grid gap-5 rounded-2xl border border-white/5 bg-[#141416] p-4 sm:p-6 md:grid-cols-2 ${styles.enter}`}>
    <div className="min-w-0 space-y-4 md:border-e md:border-white/15 md:pe-6">
      <h2 id="profile-subscription" className="flex items-center gap-2 text-base">
        <ProfileIcon name="clock" /> تا پایان اشتراک
      </h2>
      <p className="text-sm text-white/70">اطلاعات اشتراک در دسترس نیست.</p>
      <div aria-hidden="true" className="h-2 rounded-full bg-white/15" />
      <dl className="flex flex-wrap justify-between gap-3 text-xs text-white/70">
        <div className="flex gap-2"><dt>شروع اشتراک</dt><dd>—</dd></div>
        <div className="flex gap-2"><dt>پایان اشتراک</dt><dd>—</dd></div>
      </dl>
    </div>
    <button type="button" onClick={onSelect} aria-label="خرید اشتراک"
      className="group grid min-h-23 w-full min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-2 self-center rounded-[20px] border-[1.5px] border-transparent px-3 py-3 text-start shadow-[-2px_0_8px_#00d7ff55,2px_0_8px_#8a38f575] [background:linear-gradient(110deg,#202930,#272036)_padding-box,linear-gradient(90deg,#00d7ff,#782cdb)_border-box] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#bca3f5] sm:gap-4 sm:px-6">
      <span className="grid gap-2">
        <span className="text-xs leading-5">عضویت شما</span>
        <span className="text-sm leading-6 sm:text-base">کاربر معمولی</span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-sm leading-6 motion-safe:transition-colors group-hover:text-[#8a38f5] group-focus-visible:text-[#8a38f5] group-active:text-[#8a38f5] sm:gap-4 sm:text-lg">
        خرید اشتراک
        <svg aria-hidden="true" className="size-4 shrink-0 sm:size-5" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m15 3-9 9 9 9" />
        </svg>
      </span>
    </button>
  </section>;
}

export function ProfileView() {
  const [panel, setPanel] = useState<Panel>('profile');
  const logoutDialog = useRef<HTMLDialogElement>(null);
  const [viewer, setViewer] = useState<ViewerState>({ status: 'loading' });
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  async function loadFavorites(after?: string, existing: Favorites['items'] = []) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setNotice('');
    try {
      const query = new URLSearchParams({ limit: '24', ...(after && { after }) });
      const response = await fetch(viewerApi + '/me/favorites?' + query, { signal: controller.signal, cache: 'no-store' });
      if (controller.signal.aborted) return;
      if (response.status === 401) { setViewer({ status: 'guest' }); return; }
      if (!response.ok) throw new Error('Favorites unavailable');
      const page: Favorites = await response.json();
      if (!controller.signal.aborted) setViewer({ status: 'ready', favorites: { ...page, items: [...existing, ...page.items] } });
    } catch {
      if (!controller.signal.aborted) {
        if (after) setNotice('بارگیری ادامهٔ علاقه‌مندی‌ها انجام نشد.');
        else setViewer({ status: 'error' });
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const start = setTimeout(() => void loadFavorites(), 0);
    return () => { clearTimeout(start); request.current?.abort(); };
  }, []);

  async function logout() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setViewer({ status: 'loading' });
    setNotice('');
    try {
      const response = await fetch(viewerApi + '/auth/logout', { method: 'POST', signal: controller.signal, cache: 'no-store' });
      if (!response.ok && response.status !== 401) throw new Error('Logout failed');
      if (!controller.signal.aborted) setViewer({ status: 'guest' });
    } catch {
      if (!controller.signal.aborted) {
        setViewer({ status: 'error' });
        setNotice('خروج از حساب تأیید نشد.');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const status = viewer.status === 'loading' ? 'در حال بررسی حساب…'
    : viewer.status === 'guest' ? 'برای مشاهدهٔ اطلاعات حساب وارد شوید.'
      : viewer.status === 'error' ? 'دریافت اطلاعات حساب ممکن نشد.' : 'وارد حساب شده‌اید.';
  return <main dir="rtl" lang="fa" className="mx-auto grid w-full max-w-344 flex-1 items-start gap-6 px-4 pt-6 pb-12 sm:px-8 sm:pt-10 lg:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] lg:gap-10 lg:pt-12">
    <ProfileMenu panel={panel} signedIn={viewer.status === 'ready'} onSelect={setPanel} onLogout={() => logoutDialog.current?.showModal()} />
    <dialog ref={logoutDialog} aria-labelledby="logout-title" aria-describedby="logout-description"
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-154.5 overflow-y-auto rounded-[26px] border border-white/20 bg-[#1f1f1f] bg-[radial-gradient(ellipse_at_top_left,#ffffff22,transparent_42%)] p-5 text-white shadow-[inset_0_0_16px_#ffffff08] backdrop:bg-black/65 sm:p-8.5">
      <h2 id="logout-title" className="flex items-center gap-2.5 text-lg font-semibold sm:text-xl">
        <ProfileIcon name="logout" className="size-6 shrink-0" /> خروج از حساب کاربری
      </h2>
      <p id="logout-description" className="my-6 text-center text-sm text-white/75 sm:my-9 sm:text-base">از حساب خود خارج می‌شوید؟</p>
      <form method="dialog" className="grid grid-cols-2 gap-3 sm:gap-8.5">
        <button type="submit" className="min-h-12 cursor-pointer rounded-[18px] bg-[#121214] px-3 text-lg font-medium hover:bg-[#18181c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bca3f5] sm:min-h-20 sm:text-xl">انصراف</button>
        <button type="button" className="min-h-12 cursor-pointer rounded-[18px] bg-linear-to-r from-[#571bb0] to-[#603b93] px-3 text-lg font-medium shadow-[inset_2px_3px_6px_#ffffff36] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bca3f5] sm:min-h-20 sm:text-xl" onClick={() => {
          logoutDialog.current?.close();
          void logout();
        }}>خروج</button>
      </form>
    </dialog>
    <div className="w-full max-w-235 min-w-0 space-y-9 justify-self-start rounded-3xl border border-white/10 bg-[#1c1c1e] p-4 shadow-[inset_0_1px_5px_#ffffff1a] sm:space-y-11 sm:p-7 lg:p-8">
      {notice && <p role="alert">{notice}</p>}
      {viewer.status === 'error' && <button type="button" disabled={busy} className={`${actionStyle} px-4 py-2`} onClick={() => void loadFavorites()}>تلاش دوباره</button>}
      {panel === 'crown' ? <SubscriptionPanel /> : panel === 'request' ? <RequestsPanel signedIn={viewer.status === 'ready'} />
        : panel === 'comment' ? <CommentsPanel /> : panel === 'support' ? <SupportPanel signedIn={viewer.status === 'ready'} />
          : panel === 'heart' ? <section aria-labelledby="profile-favorites" className={styles.enter}>
        <h1 id="profile-favorites" className="mb-5 flex items-center gap-2 text-lg font-bold"><ProfileIcon name="heart" /> لیست علاقه‌مندی‌ها</h1>
        {viewer.status !== 'ready' ? <p role="status">{status}</p> : viewer.favorites.items.length === 0
          ? <p role="status">هنوز عنوانی به علاقه‌مندی‌ها اضافه نشده است.</p>
          : <>
            <ul className="grid grid-cols-2 gap-4 rounded-2xl bg-[#141416] p-4 sm:grid-cols-3 xl:grid-cols-4">
              {viewer.favorites.items.map(item => <li key={item.id} className="min-w-0 space-y-2 text-center">
                <div className="relative aspect-3/4 overflow-hidden rounded-xl">
                  <Artwork src={'/assets/items/' + item.id} sizes="(min-width: 1280px) 200px, (min-width: 640px) 220px, 42vw" />
                </div>
                <bdi className="wrap-anywhere">{item.title}</bdi>
                <p className="text-sm text-white/60">{item.kind === 'movie' ? 'فیلم' : 'سریال'}</p>
              </li>)}
            </ul>
            {viewer.favorites.nextCursor && <button type="button" disabled={busy} className={`${actionStyle} mt-4 px-4 py-2`}
              onClick={() => void loadFavorites(viewer.favorites.nextCursor ?? undefined, viewer.favorites.items)}>
              {busy ? 'در حال بارگیری…' : 'نمایش بیشتر'}
            </button>}
          </>}
      </section> : <>
      <section aria-labelledby="profile-heading" className={`relative flex min-h-40 min-w-0 items-center gap-4 rounded-2xl border border-[#464c77] bg-linear-to-l from-[#263869] via-[#211934] to-[#19191e] p-4 sm:min-h-60 sm:gap-6 sm:p-8 ${styles.enter}`}>
        <div className={styles.ghostClip} aria-hidden="true"><div className={styles.ghost} /></div>
        <div className="ms-auto flex min-w-0 flex-row-reverse items-center gap-4 text-left sm:gap-5">
          <div className="grid size-16 shrink-0 place-items-center rounded-full bg-linear-to-b from-[#31789f] to-[#252745] sm:size-32">
            <Image src="/header/profile.svg" width={26} height={26} alt="" className="size-7 sm:size-25" />
          </div>
          <div className="min-w-0">
            <h1 id="profile-heading" className="text-base font-bold sm:text-xl">پروفایل کاربری</h1>
            <p role="status" className="mt-2 text-xs leading-5 text-white/75 sm:text-sm">{status}</p>
          </div>
        </div>
      </section>
      <ViewingStats />
      <SubscriptionSummary onSelect={() => setPanel('crown')} />
      </>}
    </div>
  </main>;
}
