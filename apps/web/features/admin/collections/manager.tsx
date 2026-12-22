'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { adminRequest, AdminRequestError, type Collection, type CollectionDetail } from './api';
import { ItemEditor } from './item-editor';

const panel = 'rounded-xl border border-white/15 bg-[#191a25] p-4 sm:p-6';
const input = 'w-full rounded-lg border border-white/25 bg-black/25 px-3 py-2';
const button = 'cursor-pointer rounded-lg border border-[#7754ac] px-4 py-2 hover:bg-[#7754ac]/30 disabled:cursor-default disabled:opacity-50';
const failure = 'درخواست انجام نشد. دوباره تلاش کنید.';

export function CollectionManager() {
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [session, setSession] = useState<'loading' | 'signed-out' | 'ready' | 'error'>('loading');
  const [selected, setSelected] = useState<CollectionDetail | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    adminRequest<{ collections: Collection[] }>('', { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setCollections(result.collections);
      setSession('ready');
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setSession(error instanceof AdminRequestError && error.status === 401 ? 'signed-out' : 'error');
    });
    return () => { controller.abort(); pending.current?.abort(); };
  }, []);

  const signedOut = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setCollections(null);
    setSelected(null);
    setConflict(false);
    setBusy(false);
    setMessage(null);
    setSession('signed-out');
  }, []);

  async function run(task: (signal: AbortSignal) => Promise<void>, revisioned = false) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage(null);
    try {
      await task(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AdminRequestError && error.status === 401) {
        signedOut();
        setMessage({ text: 'نشست مدیر معتبر نیست. دوباره وارد شوید.', error: true });
      } else if (revisioned && error instanceof AdminRequestError && error.status === 409) {
        setConflict(true);
        setMessage({ text: 'مجموعه در نشست دیگری تغییر کرده است. برای ادامه، نسخهٔ جدید را بارگیری کنید.', error: true });
      } else {
        setMessage({ text: error instanceof AdminRequestError && error.status === 409 ? 'این شناسهٔ نشانی قبلاً استفاده شده است.' : failure, error: true });
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  async function loadList(signal: AbortSignal) {
    const result = await adminRequest<{ collections: Collection[] }>('', { signal });
    if (signal.aborted) return;
    setCollections(result.collections);
    setSession('ready');
  }

  function apply(detail: CollectionDetail, reload = false) {
    setSelected(detail);
    setCollections(current => [...(current ?? []).filter(row => row.id !== detail.id), detail]
      .sort((a, b) => a.title.localeCompare(b.title, 'fa')));
    if (reload) {
      setVersion(current => current + 1);
      setConflict(false);
    }
  }

  function open(id: string) {
    void run(async signal => {
      const detail = await adminRequest<CollectionDetail>('/' + id, { signal });
      if (!signal.aborted) apply(detail, true);
    });
  }

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    void run(async signal => {
      await adminRequest('/login', { method: 'POST', body: { identifier: data.get('identifier'), password: data.get('password') }, signal });
      await loadList(signal);
    });
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async signal => {
      const detail = await adminRequest<CollectionDetail>('', { method: 'POST', body: {
        title: data.get('title'), slug: data.get('slug'), description: String(data.get('description')).trim() || null,
      }, signal });
      if (signal.aborted) return;
      form.reset();
      apply(detail, true);
      setMessage({ text: 'مجموعه ساخته شد.' });
    });
  }

  function write(action: '' | '/publish' | '/unpublish' | '/items', body: object) {
    if (!selected || conflict) return;
    const id = selected.id;
    const revision = selected.revision;
    void run(async signal => {
      const detail = await adminRequest<CollectionDetail>('/' + id + action, {
        method: action === '' ? 'PATCH' : action === '/items' ? 'PUT' : 'POST', body: { ...body, revision }, signal,
      });
      if (signal.aborted) return;
      apply(detail);
      setMessage({ text: 'تغییرات ذخیره شد.' });
    }, true);
  }

  async function logout() {
    signedOut();
    setBusy(true);
    try {
      await adminRequest('/logout', { method: 'POST' });
    } catch {
      setMessage({ text: 'تأیید خروج از سرور ممکن نشد.', error: true });
    } finally {
      setBusy(false);
    }
  }

  const notice = message && <p role={message.error ? 'alert' : 'status'} className="my-4 text-sm">{message.text}</p>;
  if (session === 'loading') return <p role="status">در حال بررسی نشست…</p>;
  if (session === 'error') return <div className={panel}>
    <p role="alert">{failure}</p>
    {notice}
    <button className={button} disabled={busy} onClick={() => void run(loadList)}>تلاش دوباره</button>
  </div>;
  if (session === 'signed-out') return <form onSubmit={login} className={panel + ' grid max-w-md gap-4'}>
    <h2 className="text-lg font-bold">ورود مدیر</h2>
    {notice}
    <label>نام کاربری یا ایمیل<input className={input} name="identifier" autoComplete="username" required dir="ltr" /></label>
    <label>رمز عبور<input className={input} name="password" type="password" autoComplete="current-password" required dir="ltr" /></label>
    <button className={button} disabled={busy}>{busy ? 'در حال انجام…' : 'ورود'}</button>
  </form>;

  return <>
    <button className={button} onClick={() => void logout()}>خروج مدیر</button>
    {notice}
    {busy && <p role="status" className="my-3">در حال انجام…</p>}
    <div className="mt-5 grid min-w-0 gap-5 lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
      <aside className={panel + ' min-w-0'}>
        <h2 className="mb-4 text-lg font-bold">مجموعه‌ها</h2>
        {!collections?.length ? <p>مجموعه‌ای وجود ندارد.</p> : <ul className="grid gap-2">
          {collections.map(row => <li key={row.id}>
            <button type="button" className={button + ' w-full wrap-anywhere text-start'} disabled={busy || conflict}
              aria-pressed={selected?.id === row.id} onClick={() => open(row.id)}>
              {row.title} <span className="text-sm text-neutral-300">({row.publishedAt ? 'منتشرشده' : 'پیش‌نویس'})</span>
            </button>
          </li>)}
        </ul>}
        <form onSubmit={create} className="mt-6 grid gap-3">
          <h3 className="font-bold">مجموعهٔ جدید</h3>
          <label>عنوان<input className={input} name="title" required maxLength={250} /></label>
          <label>شناسهٔ نشانی<input className={input} name="slug" required maxLength={100} dir="ltr" /></label>
          <label>توضیحات<textarea className={input} name="description" maxLength={1600} /></label>
          <button className={button} disabled={busy || conflict}>ساخت مجموعه</button>
        </form>
      </aside>
      <section className={panel + ' min-w-0'} aria-label="ویرایش مجموعه">
        {!selected ? <p>یک مجموعه را برای ویرایش انتخاب کنید.</p> : <>
          <h2 className="mb-4 wrap-anywhere text-lg font-bold">{selected.title}</h2>
          {conflict && <button className={button + ' mb-4'} disabled={busy} onClick={() => open(selected.id)}>
            بارگیری نسخهٔ جدید و کنار گذاشتن تغییرات محلی
          </button>}
          <form key={selected.id + ':' + version} className="grid gap-3" onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            write('', { title: data.get('title'), description: String(data.get('description')).trim() || null });
          }}>
            <label>عنوان<input className={input} name="title" defaultValue={selected.title} required maxLength={250}
              disabled={busy || conflict} /></label>
            <label>شناسهٔ نشانی<input className={input} value={selected.slug} readOnly dir="ltr" /></label>
            <label>توضیحات<textarea className={input} name="description" defaultValue={selected.description ?? ''}
              maxLength={1600} disabled={busy || conflict} /></label>
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy || conflict}>ذخیرهٔ مشخصات</button>
              <button className={button} type="button" disabled={busy || conflict}
                onClick={() => write(selected.publishedAt ? '/unpublish' : '/publish', {})}>
                {selected.publishedAt ? 'لغو انتشار' : 'انتشار'}
              </button>
            </div>
          </form>
          <ItemEditor key={selected.id + ':' + version + ':' + selected.itemIds.join(',')} itemIds={selected.itemIds}
            disabled={busy || conflict} onSave={itemIds => write('/items', { itemIds })} onUnauthorized={signedOut} />
        </>}
      </section>
    </div>
  </>;
}
