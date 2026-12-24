import { Icon } from '@iconify/react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { westernDigits } from '../catalog/movie-card';
import { Artwork } from '../homepage/artwork';
import { MovieDownloads, type MediaGate } from './movie-downloads';
import { MovieAuthPrompt, type AuthReason } from './movie-auth-dialog';

const api = '/api/viewer/movie-details';
const control = 'cursor-pointer rounded-lg border border-white/15 px-1 py-1 hover:border-[#a879ee] focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-45';
const reactionButton = 'inline-flex min-w-0 cursor-pointer items-center justify-center gap-2 px-1 py-1 hover:text-[#a879ee] focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-45 aria-pressed:text-[#a879ee]';
const panel = 'rounded-xl border border-white/10 bg-[#20201f] shadow-[0_5px_14px_#4a276852]';
const detailIcons: Record<string, string> = {
  'lucide:bookmark': 'M6 20V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15l-6-4-6 4Z',
  'lucide:download': 'M12 3v12m-4-4 4 4 4-4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  'lucide:copy': 'M7 3h13v14H7zM4 7v13h12M2 10v12h11',
  'lucide:layout-grid': 'M3 3h6v6H3zM14 3h6v6h-6zM3 14h6v6H3zM17 13v8m-4-4h8',
  'lucide:messages-square': 'M18 11a8 8 0 0 1-8 8 9 9 0 0 1-3.5-.7L3 19l.8-3A8 8 0 1 1 18 11ZM18 7a7 7 0 0 1 3 10l.7 3-3.2-.7a7 7 0 0 1-6 .7M7 11h.1m2.9 0h.1m2.9 0h.1',
};
const anchors = [
  ['download', 'باکس دانلود', 'lucide:download'], ['details', 'جزئیات بیشتر', 'lucide:circle-ellipsis'],
  ['collection', 'کالکشن', 'lucide:copy'], ['related', 'محتوای مرتبط', 'lucide:layout-grid'],
  ['comments', 'نظرات', 'lucide:messages-square'],
] as const;

export type Edition = { edition: string; masterUrl: string | null; downloads: { quality: number; sizeBytes: string; url: string }[] };
export type Comment = { id: string; body: string; created_at: string; commentLikeCount: number; replies?: Comment[] };
export type Comments = { items: Comment[]; nextCursor: string | null; commentCount: number };
export type Modal = 'trailer' | 'login' | 'player';
export type Notice = { text: string; kind: 'removed' | 'success' | 'error' };

function symbol(icon: string, className = 'size-6') {
  const path = detailIcons[icon];
  if (path) return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true"><path d={path} /></svg>;
  return <Icon icon={icon} className={className} aria-hidden="true" />;
}

function Accordion({ id, heading, icon, children }: { id: string; heading: string; icon?: string; children: ReactNode }) {
  const large = id === 'download' || id === 'details';
  return <details id={id} className={(large ? 'rounded-[20px] bg-[#1e1e1e] open:bg-linear-to-b open:from-[#202020] open:to-[#1a191b]' : panel) + ' group scroll-mt-44'}>
    <summary className={'flex cursor-pointer list-none items-center justify-between gap-3 font-medium focus-visible:outline-[#a879ee] '
      + (large ? 'min-h-18 rounded-[20px] px-5 py-4 text-[19px] sm:min-h-22 sm:px-8 lg:min-h-20 lg:px-10 lg:text-[17px]'
        : 'px-4 py-4 sm:px-6')}>
      <span className={'flex items-center ' + (large ? 'gap-3' : 'gap-2')}>{icon && symbol(icon, large ? 'size-7 shrink-0 sm:size-6' : 'size-4')}{heading}</span>
      {large ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" className="size-6 shrink-0 group-open:rotate-180 motion-safe:transition-transform">
        <path d="m6 9 6 6 6-6" />
      </svg> : symbol('lucide:chevron-down', 'size-4 group-open:rotate-180 motion-safe:transition-transform')}
    </summary>
    <div className={large ? 'px-5 pb-6 sm:px-8 sm:pb-8 lg:px-10' : 'border-t border-white/10 px-4 py-4 sm:px-6'}>{children}</div>
  </details>;
}

function ModalDialog({ heading, close, children, auth = false }: { heading: string; close: () => void; children: ReactNode; auth?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} aria-label={heading} className={'fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl p-4 text-white backdrop:bg-black/75 sm:p-6 '
    + (auth ? 'max-w-4xl bg-[#111114]' : 'max-w-2xl border border-[#5c457a] bg-[#211c2d]')}
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    } }}>
    <div className=" flex items-center justify-between gap-3">
      <h2 className={auth ? 'sr-only' : 'font-bold'}>{heading}</h2>
      <button type="button" className={control} aria-label="بستن" onClick={close}>{symbol('lucide:x')}</button>
    </div>
    {children}
  </dialog>;
}

const commentDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', { dateStyle: 'medium', timeZone: 'UTC' });
function CommentCard({ comment }: { comment: Comment }) {
  return <article className="rounded-xl border border-white/15 bg-[#1e1e1e] p-4 shadow-[inset_0_1px_3px_#ffffff19,inset_0_-5px_9px_#7444a65c] sm:px-6">
    <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
      <span className="flex items-center gap-3 self-center sm:gap-4"><span aria-hidden="true" className="size-10 shrink-0 rounded-full bg-[#d4d4d4] sm:size-14" />کاربر CIN+</span>
      <time className="western-digits text-white/85" dateTime={comment.created_at}>{commentDate.format(new Date(comment.created_at))}</time>
    </div>
    <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <p className="min-w-0 flex-1 wrap-anywhere text-sm">{westernDigits(comment.body)}</p>
      <p className="western-digits ms-auto flex shrink-0 items-center gap-2 text-xs" aria-label={`${comment.commentLikeCount} پسند`}>
        {symbol('lucide:thumbs-up', 'size-5')}{comment.commentLikeCount}
      </p>
    </div>
    {comment.replies?.length ? <div className="mt-4 space-y-3 border-s border-white/15 ps-3">
      {comment.replies.map(reply => <CommentCard key={reply.id} comment={reply} />)}
    </div> : null}
  </article>;
}

export type MovieInteractionsProps = {
  id: string; title: ReactNode; year: number | null; poster?: string; backdrop?: string; hasTrailer: boolean; imdbScore: number | null;
  access?: 'free' | 'subscription';
  metadata: ReactNode; more: { language: string; ageRating: string; runtime: string; country: string };
  cast: ReactNode; collection: ReactNode; related: ReactNode;
};

type MovieDetailViewProps = MovieInteractionsProps & {
  item: string;
  favorite: boolean | null;
  likes: number | null;
  dislikes: number | null;
  likedHere: boolean;
  dislikedHere: boolean;
  reactionDisabled: boolean;
  signedIn: boolean;
  busy: boolean;
  media: Edition[] | null;
  mediaError: boolean;
  mediaGate: MediaGate;
  comments: Comments | null;
  commentError: boolean;
  commentLoading: boolean;
  modal: Modal | null;
  notice: Notice | null;
  authReason: AuthReason;
  formError: string;
  videoError: boolean;
  playback: string | null;
  variant: string | null;
  qualities: { quality: number; url: string }[];
  toggleFavorite: () => void;
  like: () => void;
  dislike: () => void;
  openDownloadSignIn: () => void;
  openTrailer: () => void;
  openPlayer: (url: string) => void;
  closeModal: () => void;
  selectVariant: (url: string | null) => void;
  onVideoError: () => void;
  sendComment: (event: FormEvent<HTMLFormElement>) => void;
  login: (event: FormEvent<HTMLFormElement>) => void;
  logout: () => void;
  loadMore: () => void;
};

export function MovieDetailView({
  title, year, poster, backdrop, hasTrailer, imdbScore, access, metadata, more, cast, collection, related,
  item, favorite, likes, dislikes, likedHere, dislikedHere, reactionDisabled, signedIn, busy, media, mediaError, mediaGate, comments, commentError,
  commentLoading, modal, notice, authReason, formError, videoError, playback, variant, qualities,
  toggleFavorite, like, dislike, openDownloadSignIn, openTrailer, openPlayer, closeModal, selectVariant, onVideoError,
  sendComment, login, logout, loadMore,
}: MovieDetailViewProps) {
  const commentList = useRef<HTMLDetailsElement>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const banner = backdrop && <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
    <div className="absolute inset-0 scale-110 opacity-55 blur-[26px]"><Artwork src={backdrop} sizes="100vw" /></div>
    <div className="absolute inset-0 bg-linear-to-b from-[#111114] via-[#111114]/40 to-[#14121a]" />
  </div>;

  return <main dir="rtl" lang="fa" className="bg-linear-to-b from-[#111114] via-[#181320] to-transparent">
    <section className="relative isolate">
      {banner}
      <div className="relative mx-auto grid max-w-7xl items-start gap-6 px-4 py-8 sm:px-8 md:grid-cols-[minmax(0,1fr)_minmax(11rem,34%)] lg:gap-14 lg:py-14">
        <div className="min-w-0 space-y-5">
          <h1 dir="rtl" className="flex flex-wrap items-baseline gap-x-2 text-2xl font-bold sm:text-3xl">
            {year != null && <bdi dir="ltr" className="western-digits">{year}</bdi>}<span className="min-w-0 wrap-anywhere">{title}</span>
          </h1>
          <div className="flex flex-wrap items-center  gap-3 text-sm">
            {imdbScore != null && <span className="flex items-center gap-2"><bdi className="rounded bg-[#e7c322] px-2 py-1 font-bold text-black">IMDb</bdi><bdi className="western-digits">{imdbScore}/10</bdi></span>}
            <div className="grid min-w-0 max-w-full grid-cols-2 gap-2">
              <button type="button" className={reactionButton} aria-pressed={likedHere}
                aria-label="پسندیدن فیلم" disabled={reactionDisabled} onClick={like}>
                {symbol('lucide:thumbs-up', 'size-6 shrink-0 -translate-y-0.5')}<bdi className="western-digits break-all tabular-nums">({likes ?? '—'})</bdi>
              </button>
              <button type="button" className={reactionButton} aria-pressed={dislikedHere}
                aria-label="نپسندیدن فیلم" disabled={reactionDisabled} onClick={dislike}>
                {symbol('lucide:thumbs-down', 'size-6 shrink-0 translate-y-0.5')}<bdi className="western-digits break-all tabular-nums">({dislikes ?? '—'})</bdi>
              </button>
            </div>
          </div>
          {metadata}
        </div>
        <div className="mx-auto w-full max-w-95">
          <div className="relative">
            <div className="relative aspect-194/250 overflow-hidden rounded-xl"><Artwork src={poster} sizes="(min-width: 768px) 34vw, 75vw" /></div>
            <button type="button" aria-label={favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
              aria-pressed={favorite ?? false} disabled={busy} onClick={toggleFavorite}
              className="absolute inset-e-2 top-0 grid size-10 cursor-pointer place-items-center rounded-lg border border-[#46394e] bg-[#191921]/90 shadow-[0_0_12px_#41334a55] hover:border-[#a879ee] focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-45 md:inset-e-full md:me-2">
              {symbol('lucide:bookmark', favorite ? 'size-6 fill-[#a879ee] text-[#c8aaff]' : 'size-6 text-white')}
            </button>
          </div>
          {hasTrailer && <button type="button" onClick={openTrailer}
            className="mt-5 flex min-h-14 w-full cursor-pointer items-center justify-center gap-3 rounded-lg border border-[#39304b] bg-[#211e30] text-sm font-medium shadow-[inset_0_1px_4px_#9d7ece40] hover:border-[#7754ac] focus-visible:outline-[#a879ee] active:bg-[#302742] motion-safe:transition-colors">
            <svg viewBox="0 0 24 24" className="size-6" fill="currentColor" aria-hidden="true"><path d="M6 4.75a1.5 1.5 0 0 1 2.29-1.27l12 7.25a1.5 1.5 0 0 1 0 2.54l-12 7.25A1.5 1.5 0 0 1 6 19.25z" /></svg>
            پخش تریلر
          </button>}
        </div>
      </div>
    </section>

    <div className="mx-auto max-w-7xl px-4 pb-12 sm:px-8">
      <nav aria-label="بخش‌های فیلم" className="z-10 flex gap-15 overflow-x-auto whitespace-nowrap border-b border-white/20 bg-[#14131a]/95 py-3 text-[16px]/5 lg:sticky lg:top-24">
        {anchors.map(([key, label, icon]) => <a key={key} href={'#' + key}
          className="flex shrink-0 cursor-pointer items-center gap-2 px-1 hover:text-[#a879ee] focus-visible:outline-[#a879ee]">{symbol(icon)}{label}</a>)}
      </nav>
      <div className="mt-8 space-y-7">
        <Accordion id="download" heading="باکس دانلود" icon="lucide:download">
          <MovieDownloads editions={media} error={mediaError} access={access} gate={mediaGate}
            openPlayer={openPlayer} openSignIn={openDownloadSignIn} />
        </Accordion>
        <Accordion id="details" heading="جزئیات بیشتر">
          <dl className="grid overflow-hidden rounded-xl border border-white/10 sm:grid-cols-2">
            {[
              ['زبان', more.language], ['ردهٔ سنی', more.ageRating],
              ['دوبله', media?.some(edition => edition.edition === 'persian_dubbed') ? 'فارسی' : ''], ['زمان', more.runtime],
              ['زیرنویس', media?.some(edition => edition.edition === 'original_fa_burned') ? 'فارسی چسبیده' : ''], ['کشور', more.country],
            ].map(([label, value], index) => <div key={label}
              className={'flex min-h-14 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[14px]/5 sm:min-h-16 sm:px-6 '
                + (index < 5 ? 'border-b border-white/10 sm:border-b-0 ' : '')
                + (index < 4 ? 'sm:border-b sm:border-white/10 ' : '')
                + (index % 2 === 0 ? 'sm:border-e sm:border-e-white/10' : '')}>
              <dt className="text-white/80">{label} :</dt><dd className="western-digits min-w-0 wrap-anywhere"><bdi>{value || 'نامشخص'}</bdi></dd>
            </div>)}
          </dl>
        </Accordion>
        <section aria-label="ستارگان" className="py-5">{cast}</section>
        {([['collection', 'کالکشن', 'lucide:copy', collection], ['related', 'محتوای مرتبط', 'lucide:layout-grid', related]] as const)
          .map(([key, label, icon, children]) => <section key={key} id={key} className="scroll-mt-44 py-4">
            <h2 className="mb-5 flex items-center gap-2 font-medium text-lg">{symbol(icon)}{label}</h2>
            <div className={key === 'collection' ? 'rounded-xl bg-[#292532] p-4' : 'py-2'}>{children}</div>
          </section>)}
        <section id="comments" className="scroll-mt-44 pt-4 md:pt-6">
          <h2 className="mb-5 font-medium text-lg sm:mb-7 sm:px-6">
            <button type="button" aria-controls="comment-list" aria-expanded={commentsOpen}
              className="flex cursor-pointer items-center gap-2 rounded-sm focus-visible:outline-[#a879ee]"
              onClick={() => { if (commentList.current) commentList.current.open = !commentList.current.open; }}>
              {symbol('lucide:messages-square')}نظرات
            </button>
          </h2>
          <details id="comment-list" ref={commentList} onToggle={event => setCommentsOpen(event.currentTarget.open)} className="group">
            <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 rounded-xl border border-white/8 bg-linear-to-b from-[#202020] to-[#171619] px-4 py-3 text-sm font-medium shadow-[inset_0_-8px_14px_#39286659] focus-visible:outline-[#a879ee] group-open:border-transparent group-open:bg-none group-open:shadow-none sm:min-h-20 sm:px-6">
              <span className="flex items-center gap-2">تعداد نظرات <bdi className="western-digits text-base">{comments?.commentCount ?? '—'}</bdi></span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true" className="size-5 group-open:rotate-180 motion-safe:transition-transform"><path d="m6 9 6 6 6-6" /></svg>
            </summary>
            <div className="px-3 pb-2 sm:px-6">
              {commentError && <p role="alert">دریافت نظرات ممکن نشد.</p>}
              {!comments && !commentError && <p role="status">در حال دریافت نظرات…</p>}
              {comments && (comments.items.length ? <div className="space-y-4">{comments.items.map(comment => <CommentCard comment={comment} key={comment.id} />)}</div>
                : <p>هنوز نظری منتشر نشده است.</p>)}
              {comments?.nextCursor && <button className={control + ' mt-3'} type="button" disabled={commentLoading} onClick={loadMore}>نظرات بیشتر</button>}
            </div>
          </details>
          <form className="mt-6 space-y-5 rounded-xl bg-[#111114] px-4 py-5 sm:px-6 lg:space-y-6 lg:pt-8 lg:pb-7.5" onSubmit={sendComment} noValidate={!signedIn}>
            <label className="block text-lg font-bold" htmlFor="movie-comment">نظر تو چیه؟</label>
            <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_10.625rem] lg:gap-10">
              <textarea id="movie-comment" name="comment" rows={2} required maxLength={2000}
                className="min-h-17 w-full min-w-0 rounded-2xl bg-[#20201f] px-5 py-3 text-sm outline-[#a879ee] lg:px-10"
                placeholder="نظر خود را بنویسید ..." />
              <button type="submit" className="min-h-14 w-full cursor-pointer rounded-xl bg-linear-to-l from-[#674395] to-[#5315af] px-4 py-2 font-medium text-white shadow-[inset_0_4px_9px_#a06ae580] hover:brightness-110 focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-45" disabled={busy}>ثبت نظر</button>
            </div>
            {signedIn && <button className={control} type="button" onClick={logout}>خروج</button>}
          </form>
        </section>
      </div>
    </div>

    {notice && <div role={notice.kind === 'error' ? 'alert' : 'status'} dir="rtl"
      className={'fixed bottom-6 inset-e-4 z-50 flex min-h-18 w-[min(359px,calc(100%-2rem))] items-center gap-3 rounded-[15px] px-5 text-base text-white sm:inset-e-6 ' +
        (notice.kind === 'success' ? 'bg-[#352e3e]' : 'bg-[#3e201f]')}>
      {symbol(notice.kind === 'success' ? 'lucide:circle-check' : 'lucide:circle-alert',
        notice.kind === 'success' ? 'size-6 shrink-0 text-[#956dff]' : 'size-6 shrink-0')}
      <span aria-hidden="true" className="h-6 border-s border-white/30" />
      <span>{notice.text}</span>
    </div>}
    {modal && <ModalDialog key={modal} heading={{ trailer: 'پخش تریلر', player: 'پخش آنلاین', login: 'ورود به CIN+' }[modal]}
      close={closeModal} auth={modal === 'login'}>
      {modal === 'login' && <MovieAuthPrompt reason={authReason} login={login} error={formError} busy={busy} />}
      {modal === 'player' && qualities.length > 0 && <label className="mb-3 flex items-center gap-2 text-sm">
        کیفیت<select className={control + ' western-digits bg-[#211c2d]'} value={variant ?? ''} onChange={event => selectVariant(event.target.value || null)}>
          <option value="">خودکار</option>
          {qualities.map(({ quality, url }) => <option key={url} value={url}>{quality}p</option>)}
        </select>
      </label>}
      {(modal === 'trailer' || modal === 'player') && (videoError
        ? <p role="alert">پخش در این مرورگر یا برای این نسخه در دسترس نیست.</p>
        : <video controls playsInline autoPlay={modal === 'trailer'} preload="metadata" className="aspect-video w-full rounded-lg bg-black"
          src={modal === 'trailer' ? api + item + '/trailer' : variant ?? playback ?? undefined} onError={onVideoError} />)}
    </ModalDialog>}
  </main>;
}
