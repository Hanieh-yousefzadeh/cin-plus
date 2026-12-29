'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { catalogPagination } from '../../../../shared/catalog-pagination';
import { catalogDisplayTitle } from '../../../web/features/catalog/display-title';
import { Icon, SidebarIcon } from '../../components/icon';
import type { AdminCatalogFilters, AdminCatalogKind, AdminCatalogPage, AdminDraftKind } from '../../lib/server/api';

const number = new Intl.NumberFormat('fa-IR', { useGrouping: false });
const tabs = [{ kind: 'movies', label: 'فیلم' }, { kind: 'series', label: 'سریال' }] as const;
const draftTabs = [{ kind: 'all', label: 'همه' }, ...tabs] as const;
type DraftPreview = { kind: AdminDraftKind; data: AdminCatalogPage | null };
type Title = AdminCatalogPage['items'][number];

function catalogHref(kind: AdminCatalogKind, { status, page, q, genre }: AdminCatalogFilters, browseHref?: string) {
  const params = new URLSearchParams();
  if (kind === 'series') params.set('tab', kind);
  if (status === 'draft') params.set('status', status);
  if (q) params.set('q', q);
  if (q && browseHref) params.set('browse', browseHref);
  if (genre) params.set('genre', genre);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return '/catalogs' + (query ? '?' + query : '');
}

function catalogBrowseHref(value: string | null) {
  if (!value || !/^\/catalogs(?:\?|$)/.test(value)) return null;
  const url = new URL(value, 'http://localhost');
  if (url.pathname !== '/catalogs' || url.hash || url.searchParams.has('q')) return null;
  return url.pathname + url.search;
}

export function CatalogPage({ kind, filters, data, drafts }: {
  kind: AdminCatalogKind;
  filters: AdminCatalogFilters;
  data: AdminCatalogPage | null;
  drafts: DraftPreview | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState(filters.q);
  const [selection, setSelection] = useState<string[]>([]);
  const [deleteTargets, setDeleteTargets] = useState<Title[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [notice, setNotice] = useState(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const draft = filters.status === 'draft';
  const series = kind === 'series';
  const label = series ? 'سریال' : 'فیلم';
  const selectedGenre = filters.genre && data?.genres.some(genre => genre.id === filters.genre);
  const rows = data?.items ?? [];
  const selectedRows = rows.filter(row => selection.includes(row.id));
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;
  const browseHref = (filters.q ? catalogBrowseHref(searchParams.get('browse')) : null)
    ?? catalogHref(kind, { ...filters, q: '', page: filters.q ? 1 : data?.page ?? filters.page });
  const currentHref = catalogHref(kind, filters, browseHref);
  const draftHref = (filter: AdminDraftKind, page = 1) => currentHref + (currentHref.includes('?') ? '&' : '?') +
    new URLSearchParams({ drafts: filter, ...(page > 1 && { draftPage: String(page) }) });

  function clearSearch() {
    setQuery('');
    if (filters.q) router.replace(browseHref, { scroll: false });
  }

  function submitFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const q = String(form.get('q') ?? '').trim();
    if (!q && filters.q) {
      clearSearch();
      return;
    }
    const href = catalogHref(kind, { ...filters, q, genre: String(form.get('genre') ?? ''), page: 1 }, browseHref);
    if (filters.q) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }

  async function deleteContent() {
    if (deleteTargets.length === 0 || deleting) return;
    setDeleting(true);
    setDeleteError(false);
    const ids = deleteTargets.map(item => item.id);
    try {
      const response = ids.length === 1
        ? await fetch('/api/admin/catalog/delete/' + ids[0], { method: 'POST' })
        : await fetch('/api/admin/catalog/delete/bulk', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
        });
      if (response.status === 401) {
        router.replace('/login');
        return;
      }
      if (response.status !== 204) {
        setDeleteError(true);
        return;
      }
      setSelection(current => current.filter(id => !ids.includes(id)));
      deleteDialog.current?.close();
      setNotice(true);
      router.refresh();
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  }

  return <section className="admin-catalog" aria-labelledby="catalog-heading">
    <header className="account">
      <span className="avatar"><Icon name="user" /></span>
      <bdi>{data?.admin.username ?? 'مدیر سین‌پلاس'}</bdi>
    </header>
    <h1 id="catalog-heading"><SidebarIcon name="cinema" />{draft ? 'پیش‌نویس فیلم و سریال‌ها' : 'فیلم و سریال‌های منتشر شده'}</h1>
    <nav className="catalog-tabs" aria-label="نوع محتوا">
      {tabs.map(tab => <Link key={tab.kind} aria-current={tab.kind === kind ? 'page' : undefined}
        href={catalogHref(tab.kind, tab.kind === kind ? filters : { ...filters, genre: '', page: 1 }, browseHref)}
        replace={Boolean(filters.q)}>{tab.label}</Link>)}
    </nav>
    <div className="catalog-toolbar">
      <form className="catalog-filters" action="/catalogs" role="search" onSubmit={submitFilters}>
        {kind === 'series' && <input type="hidden" name="tab" value={kind} />}
        {draft && <input type="hidden" name="status" value="draft" />}
        <div className="catalog-search">
          <input type="search" aria-label={'جستجوی ' + label} placeholder={'جستجوی ' + label + ' ...'}
            name="q" maxLength={250} value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button className="catalog-search-clear" type="button" aria-label="پاک کردن جستجو" onClick={clearSearch}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>}
          <button className="catalog-search-submit" type="submit" aria-label="جستجو">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" />
            </svg>
          </button>
        </div>
        <div className="catalog-genre">
          <select name="genre" aria-label="ژانر" defaultValue={filters.genre} onChange={event => event.currentTarget.form?.requestSubmit()}>
            <option value="">ژانر</option>
            {filters.genre && !selectedGenre && <option value={filters.genre}>ژانر انتخاب‌شده</option>}
            {data?.genres.map(genre => <option key={genre.id} value={genre.id}>{genre.name}</option>)}
          </select>
          <Icon name="chevron" />
        </div>
      </form>
      <div className="catalog-actions">
        {selectedRows.length > 0 && <button type="button" className="catalog-toolbar-delete"
          aria-label="حذف محتوای انتخاب‌شده" aria-haspopup="dialog" onClick={() => {
            setDeleteTargets(selectedRows);
            setDeleteError(false);
            setNotice(false);
            deleteDialog.current?.showModal();
          }}><Trash /></button>}
        <Link className="catalog-drafts" href={draft ? catalogHref(kind, { ...filters, status: 'published', page: 1 }) : draftHref('all')}
          aria-haspopup={draft ? undefined : 'dialog'} scroll={false}>
          <Pencil />{draft ? 'منتشر شده' : 'پیش‌نویس‌ها'}
        </Link>
        <Link className="catalog-add" href="/add-content">
          افزودن محتوا <span aria-hidden="true">+</span>
        </Link>
      </div>
    </div>
    {data ? <>
      <div className="catalog-table-frame" role="region" aria-label="جدول فیلم‌ها و سریال‌ها" tabIndex={0}>
        <table className={series ? 'catalog-table catalog-series-table' : 'catalog-table'}>
          <thead><tr>
            <th scope="col"><input type="checkbox" aria-label="انتخاب همه ردیف‌های این صفحه" checked={allSelected} disabled={!rows.length}
              ref={checkbox => { if (checkbox) checkbox.indeterminate = selectedRows.length > 0 && !allSelected; }}
              onChange={event => setSelection(event.currentTarget.checked ? rows.map(row => row.id) : [])} /></th>
            <th scope="col">ردیف</th><th scope="col">نام</th><th scope="col" className="catalog-genre-cell">ژانر</th>
            {series && <th scope="col" className="catalog-series-counts">تعداد فصل / قسمت</th>}
            <th scope="col" className="catalog-quality-cell">کیفیت</th><th scope="col">سال</th><th scope="col">وضعیت</th>
          </tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={series ? 8 : 7} className="catalog-empty">محتوایی یافت نشد.</td></tr>}
            {rows.map((item, index) => <tr key={item.id}>
              <td><input type="checkbox" aria-label={'انتخاب ' + item.title} checked={selection.includes(item.id)}
                onChange={event => {
                  const checked = event.currentTarget.checked;
                  setSelection(current => checked ? [...current, item.id] : current.filter(id => id !== item.id));
                }} /></td>
              <td>{number.format((data.page - 1) * data.pageSize + index + 1)}</td>
              <td><CatalogTitle title={item.title} /></td>
              <td className="catalog-genre-cell"><div className="catalog-badges catalog-genres">
                {item.genres.length ? item.genres.map(genre => <span key={genre.id}>{genre.name}</span>) : '—'}
              </div></td>
              {series && <td className="catalog-series-counts">
                {item.seriesCounts ? <>
                  <div>فصل : {number.format(item.seriesCounts.seasons)}</div>
                  <div>قسمت : {number.format(item.seriesCounts.episodes)}</div>
                </> : '—'}
              </td>}
              <td className="catalog-quality-cell"><QualityBadges qualities={item.qualities} stackWhenNarrow={series} /></td>
              <td><bdi>{item.year ?? '—'}</bdi></td>
              <td><span className={draft ? 'catalog-status draft' : 'catalog-status'}>{draft ? 'پیش‌نویس' : 'منتشر شده'}</span></td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {data.pageCount > 1 && <Pagination kind={kind} filters={filters} page={data.page} pageCount={data.pageCount} browseHref={browseHref} />}
    </> : <p className="error" role="alert">دریافت فهرست ممکن نشد.{' '}
      <button className="catalog-retry" type="button" onClick={() => router.refresh()}>تلاش دوباره</button>
    </p>}
    <dialog ref={deleteDialog} className="catalog-dialog catalog-delete-dialog" aria-labelledby="catalog-delete-title"
      aria-describedby="catalog-delete-description" onCancel={event => { if (deleting) event.preventDefault(); }}>
      <span className="catalog-delete-icon"><Trash /></span>
      <h2 id="catalog-delete-title">حذف محتوا</h2>
      <p id="catalog-delete-description">
        تعداد موارد انتخاب‌شده برای حذف: {number.format(deleteTargets.length)}<br />
        با حذف این موارد، دسترسی کاربران به آن‌ها متوقف می‌شود.
      </p>
      {deleteTargets.length <= 2 && deleteTargets.map(item => <div key={item.id} className="catalog-delete-item">
        <span>{item.kind === 'movie' ? 'فیلم سینمایی' : 'سریال'}</span>
        <CatalogTitle title={item.title} />{item.year !== null && <span>{number.format(item.year)}</span>}
      </div>)}
      {deleteError && <p className="error" role="alert">حذف محتوا انجام نشد. دوباره تلاش کنید.</p>}
      <div className="catalog-delete-buttons">
        <button type="button" disabled={deleting} onClick={() => deleteDialog.current?.close()}>انصراف</button>
        <button type="button" disabled={deleting || deleteTargets.length === 0} onClick={deleteContent}>{deleting ? 'در حال حذف…' : 'حذف محتوا'}</button>
      </div>
    </dialog>
    {notice && <p className="catalog-delete-notice" role="status">محتوا حذف شد <span aria-hidden="true">✓</span></p>}
    {drafts && <DraftDialog preview={drafts} href={draftHref} close={() => router.replace(currentHref, { scroll: false })}
      retry={() => router.refresh()} />}
  </section>;
}

function QualityBadges({ qualities, stackWhenNarrow }: { qualities: number[]; stackWhenNarrow: boolean }) {
  const group = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);

  useEffect(() => {
    const container = group.current;
    if (!container || !stackWhenNarrow || qualities.length < 2) return;
    const badges = [...container.children];
    const observer = new ResizeObserver(() => {
      const gap = Number.parseFloat(getComputedStyle(container).columnGap);
      const total = badges.reduce((width, badge) => width + badge.getBoundingClientRect().width, 0)
        + (badges.length - 1) * gap;
      setStacked(total > container.getBoundingClientRect().width);
    });
    observer.observe(container);
    for (const badge of badges) observer.observe(badge);
    return () => observer.disconnect();
  }, [qualities, stackWhenNarrow]);

  return <div ref={group} className={stackWhenNarrow && qualities.length > 1 && stacked
    ? 'catalog-badges catalog-qualities stacked' : 'catalog-badges catalog-qualities'}>
    {qualities.length ? qualities.map(quality => <span key={quality}>{quality}</span>) : '—'}
  </div>;
}

function Pagination({ kind, filters, page, pageCount, browseHref }: {
  kind: AdminCatalogKind; filters: AdminCatalogFilters; page: number; pageCount: number; browseHref: string;
}) {
  const { numberedPages, overflowPage, previousPage, nextPage } = catalogPagination(page, pageCount);
  const href = (target: number) => catalogHref(kind, { ...filters, page: target }, browseHref);
  const replace = Boolean(filters.q);
  return <nav className="catalog-pagination" aria-label="صفحه‌بندی فهرست">
    {previousPage !== null ? <Link className="catalog-prev" href={href(previousPage)} replace={replace}
      aria-label="قبلی"><Icon name="chevron" /></Link>
      : <span className="catalog-prev" aria-hidden="true"><Icon name="chevron" /></span>}
    {numberedPages.map(value => <Link key={value} href={href(value)} replace={replace} aria-current={value === page ? 'page' : undefined}
      aria-label={'صفحه ' + number.format(value)}>{number.format(value)}</Link>)}
    {pageCount > 2 && overflowPage !== 3 && <span className="catalog-page-gap" aria-hidden="true">…</span>}
    {overflowPage !== null && <span aria-current="page" aria-label={'صفحه ' + number.format(overflowPage)}>
      {number.format(overflowPage)}
    </span>}
    {nextPage !== null ? <Link className="catalog-next" href={href(nextPage)} replace={replace} rel="next">
      <span className="catalog-next-label">بعدی</span><Icon name="chevron" />
    </Link> : <span className="catalog-next" aria-disabled="true">
      <span className="catalog-next-label">بعدی</span><Icon name="chevron" />
    </span>}
  </nav>;
}

function CatalogTitle({ title }: { title: string }) {
  const display = catalogDisplayTitle(title);
  return display === 'Body Problem 3'
    ? <bdi dir="ltr" className="catalog-inline-title">{display}</bdi>
    : <bdi>{display}</bdi>;
}

function Pencil() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M13 21h8M3 21l1-5L17 3a2 2 0 0 1 3 3L7 20l-4 1z" />
  </svg>;
}

function Trash() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
  </svg>;
}

function DraftDialog({ preview, href, close, retry }: {
  preview: DraftPreview;
  href: (kind: AdminDraftKind, page?: number) => string;
  close: () => void;
  retry: () => void;
}) {
  const { data, kind } = preview;
  return <dialog className="catalog-dialog catalog-draft-dialog" aria-labelledby="catalog-draft-title" onClose={close}
    ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}>
    <div className="catalog-draft-panel">
      <header>
        <h2 id="catalog-draft-title"><Pencil /> محتوای پیش‌فرض</h2>
        <button type="button" className="catalog-draft-close" aria-label="بستن" onClick={event => event.currentTarget.closest('dialog')?.close()}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round"><path d="m5 5 14 14M19 5 5 19" /></svg>
        </button>
      </header>
      <div className="catalog-draft-controls">
        <nav aria-label="نوع پیش‌نویس">
          {draftTabs.map(tab => <Link key={tab.kind} href={href(tab.kind)} scroll={false} aria-current={kind === tab.kind ? 'page' : undefined}>
            {tab.label}
          </Link>)}
        </nav>
        {data && <span className="catalog-draft-count">تعداد کل {number.format(data.total)}</span>}
      </div>
      {!data ? <p className="error" role="alert">دریافت پیش‌نویس‌ها ممکن نشد.{' '}
        <button type="button" className="catalog-retry" onClick={retry}>تلاش دوباره</button>
      </p> : <>
        {data.items.length ? <ul className="catalog-draft-list">
          {data.items.map(item => <li key={item.id}>
            <span className="catalog-draft-poster">
              <Icon name="poster" />
              {item.hasPoster && <Image src={'/api/admin/catalog/poster/' + item.id} alt="" width={78} height={72} unoptimized
                onError={event => { event.currentTarget.hidden = true; }} />}
            </span>
            <div className="catalog-draft-details">
              <CatalogTitle title={item.title} />
              <small>ژانر {item.genres.length ? item.genres.map(genre => genre.name).join('، ') : '—'}</small>
            </div>
            <span className="catalog-draft-badge">پیش‌نویس</span>
            <Link className="catalog-draft-open" aria-label={'نمایش در فهرست پیش‌نویس‌ها، ' + item.title}
              href={catalogHref(item.kind === 'movie' ? 'movies' : 'series', { status: 'draft', page: 1, q: item.title, genre: '' })}>
              <Icon name="chevron" />
            </Link>
          </li>)}
        </ul> : <p className="catalog-draft-empty">پیش‌نویسی یافت نشد.</p>}
        {data.pageCount > 1 && <nav className="catalog-draft-pages" aria-label="صفحه‌بندی پیش‌نویس‌ها">
          {data.page > 1 && <Link href={href(kind, data.page - 1)} scroll={false}>قبلی</Link>}
          <span aria-current="page">{number.format(data.page)}</span>
          {data.page < data.pageCount && <Link href={href(kind, data.page + 1)} scroll={false}>بعدی</Link>}
        </nav>}
      </>}
    </div>
  </dialog>;
}
