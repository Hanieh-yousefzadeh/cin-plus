'use client';

import { contactSocialLinks } from '../../../../shared/contact-social-links';
import Image from 'next/image';
import { useRef, useState, useTransition } from 'react';
import { Icon } from '../../components/icon';
import type { ContactContent, ContactSlot } from '../../lib/server/api';
import { saveContact, uploadContactAsset } from './actions';

const panel = 'rounded-2xl bg-[#181818] p-4 sm:p-6 lg:p-10';
const edit = 'inline-flex h-10 items-center gap-2 rounded-lg border border-white/80 bg-transparent px-3 hover:bg-white/10';
const primary = 'rounded-lg border-0 bg-[#702bc7] px-5 py-3 text-white hover:bg-[#8234df] disabled:opacity-50';
const field = 'min-w-0 w-full rounded-lg border border-white/20 bg-[#212121] px-3 py-2 text-white';
const fields = [{ key: 'phone', label: 'شماره تماس' }, { key: 'email', label: 'ایمیل' }, { key: 'address', label: 'نشانی' }] as const;
const imageSlots = [{ key: 'banner', label: 'بنر' }, { key: 'mascot', label: 'تصویر شخصیت' }] as const;
const editDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tehran',
});
const editTime = new Intl.DateTimeFormat('fa-IR', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tehran',
});

function EditMark() {
  return <><svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round"><path d="m4 16 11-11a2 2 0 0 1 3 3L7 19H4z M11 19h9" /></svg><span className="text-sm">ویرایش</span></>;
}

function ContactAsset({ slot, label, index, url }: { slot: ContactSlot; label: string; index: number; url?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [revision, setRevision] = useState(0);
  const [dimensions, setDimensions] = useState('');
  const [message, setMessage] = useState('');
  const [pending, run] = useTransition();

  return <article className="min-h-50 min-w-0 rounded-xl bg-[#212121] p-4 lg:p-6">
    <header className="flex items-center justify-between gap-2">
      <span>فایل {index + 1}</span>
      <button ref={trigger} type="button" className={edit} aria-haspopup="dialog" aria-label={'ویرایش ' + label}
        onClick={() => { setMessage(''); dialog.current?.showModal(); }}><EditMark /></button>
    </header>
    {url ? <div className="mt-6 flex flex-wrap items-center justify-end gap-4">
      <div dir="ltr" className="grid gap-3 text-xs"><span className="text-sm text-[#a48ae6]">SVG</span>{dimensions && <span>{dimensions}</span>}</div>
      <Image key={revision} src={url} alt={label} width={200} height={80} unoptimized
        className={slot === 'banner' ? 'h-16 w-auto max-w-full rounded-xl object-contain' : 'h-20 w-auto max-w-full object-contain'}
        onLoad={({ currentTarget: image }) => setDimensions(image.naturalWidth && image.naturalHeight ? image.naturalWidth + 'px × ' + image.naturalHeight + 'px' : '')}
        onError={() => setDimensions('')} />
    </div> : <div className="mt-6 text-sm text-white/60">تصویری ثبت نشده است.</div>}
    <dialog ref={dialog} aria-label={'ویرایش ' + label}
      className="m-auto w-[calc(100%-2rem)] max-w-116 rounded-2xl border-0 bg-[#181818] p-6 text-white backdrop:bg-black/65 sm:p-10"
      onCancel={event => { if (pending) event.preventDefault(); }}
      onClose={event => {
        event.currentTarget.querySelector('form')?.reset();
        trigger.current?.focus();
      }}>
      <form className="grid gap-5" onSubmit={event => {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        run(async () => {
          const error = await uploadContactAsset(slot, data);
          if (error) { setMessage(error); return; }
          form.reset();
          setDimensions('');
          setRevision(value => value + 1);
          dialog.current?.close();
        });
      }}>
        <h2>عکس جدید را انتخاب کنید</h2>
        <label className="grid gap-2">فایل SVG<input type="file" name="asset" required accept=".svg,image/svg+xml" className={field} /></label>
        {message && <p role="alert" className="text-red-300">{message}</p>}
        <div className="grid grid-cols-2 gap-4">
          <button type="button" disabled={pending} className={edit + ' justify-center'}
            onClick={event => { event.currentTarget.form?.reset(); dialog.current?.close(); }}>انصراف</button>
          <button type="submit" disabled={pending} className={primary}>{pending ? 'در حال ذخیره…' : 'ذخیره تغییرات'}</button>
        </div>
      </form>
    </dialog>
  </article>;
}

export function ContactEditor({ initial, assets, lastEditedAt }: {
  initial: ContactContent; assets: Partial<Record<ContactSlot, string>>; lastEditedAt: string | null;
}) {
  const [content, setContent] = useState(initial);
  const [published, setPublished] = useState(initial);
  const [editingBody, setEditingBody] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [pending, run] = useTransition();
  const details = fields.filter(({ key }) => content[key]);
  const hasSaved = Boolean(published.body || published.socialLinks.length || fields.some(({ key }) => published[key]) || Object.keys(assets).length);
  const edited = lastEditedAt ? new Date(lastEditedAt) : null;

  function updateLink(index: number, update: Partial<ContactContent['socialLinks'][number]>) {
    setContent(value => ({ ...value, socialLinks: value.socialLinks.map((link, position) => position === index ? { ...link, ...update } : link) }));
  }

  return <div className="mt-5 grid gap-6 lg:gap-10"><form id="contact-content-form"
    className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#181818] p-4 sm:p-8" onSubmit={event => {
    event.preventDefault();
    if (pending) return;
    run(async () => {
      const error = await saveContact(content);
      if (!error) setPublished(content);
      setNotice({ error: Boolean(error), text: error ?? 'تغییرات منتشر شد.' });
    });
  }}>
      <button type="submit" disabled={pending} className={primary + ' inline-flex items-center gap-2'}><Icon name="add" />
        <span className="text-sm">{pending ? 'در حال ثبت…' : 'ثبت تغییرات و انتشار'}</span>
      </button>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:gap-x-8">
        {hasSaved && <span className="rounded-full border border-white/80 px-4 py-2">منتشر شده</span>}
        {edited && Number.isFinite(edited.valueOf()) && <time dateTime={edited.toISOString()} className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:gap-x-7">
          <span>آخرین ویرایش:</span><bdi>{editDate.format(edited)}</bdi>
          <span>ساعت <bdi>{editTime.format(edited)}</bdi></span>
        </time>}
      </div>
      {notice && <span role={notice.error ? 'alert' : 'status'} className={'basis-full text-sm ' + (notice.error ? 'text-red-300' : 'text-green-300')}>{notice.text}</span>}
    </form>
    <section aria-labelledby="contact-images" className={panel + ' grid gap-7 lg:gap-11'}>
      <h2 id="contact-images" className="flex items-center gap-2"><Icon name="poster" /><span className="text-base">عکس صفحه</span></h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6 lg:[&>article:first-child]:col-start-2">
        {imageSlots.map(({ key, label }, index) => <ContactAsset key={key} slot={key} label={label} index={index} url={assets[key]} />)}
      </div>
    </section>
    <section aria-labelledby="contact-intro" className={panel + ' grid gap-6'}>
      <header className="flex items-center justify-between gap-3">
        <h2 id="contact-intro"><span className="text-base">تماس با ما</span></h2>
        <button type="button" className={edit} aria-expanded={editingBody} onClick={() => setEditingBody(value => !value)}><EditMark /></button>
      </header>
      {editingBody ? <label className="grid gap-2 text-sm">متن معرفی
        <textarea className={field} rows={5} maxLength={20000} value={content.body}
          onChange={event => setContent({ ...content, body: event.target.value })} />
      </label> : <div className="min-h-36 whitespace-pre-wrap wrap-break-word rounded-xl bg-[#212121] p-6 leading-loose">
        {content.body || 'متنی ثبت نشده است.'}
      </div>}
    </section>
    <section aria-label="راه‌های ارتباطی" className={panel + ' grid gap-8 lg:gap-14'}>
      <button type="button" className={edit + ' justify-self-end'} aria-expanded={editingDetails}
        onClick={() => setEditingDetails(value => !value)}><EditMark /></button>
      {editingDetails ? <div className="grid gap-4">
        {fields.map(({ key, label }) => <label key={key} className="grid gap-2 text-sm">{label}
          <input form="contact-content-form" className={field} type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
            value={content[key] ?? ''} onChange={event => setContent({ ...content, [key]: event.target.value || null })} />
        </label>)}
        {content.socialLinks.map((link, index) => <fieldset key={index} className="grid gap-3 rounded-xl border border-white/20 p-4 sm:grid-cols-2">
          <legend>پیوند {index + 1}</legend>
          <label className="grid gap-2 text-sm">نام<input form="contact-content-form" required className={field} value={link.label}
            onChange={event => updateLink(index, { label: event.target.value })} /></label>
          <label className="grid gap-2 text-sm">نشانی پیوند<input form="contact-content-form" required type="url" dir="ltr" className={field} value={link.url}
            onChange={event => updateLink(index, { url: event.target.value })} /></label>
          <button type="button" className={edit + ' justify-self-start'} onClick={() => setContent(value => ({
            ...value, socialLinks: value.socialLinks.filter((_, position) => position !== index),
          }))}>حذف پیوند</button>
        </fieldset>)}
        {content.socialLinks.length < 20 && <button type="button" className={edit + ' justify-self-start'} onClick={() => setContent(value => ({
          ...value, socialLinks: [...value.socialLinks, { label: '', url: '' }],
        }))}>افزودن پیوند</button>}
      </div> : <ul className="m-0 flex list-none flex-wrap justify-center gap-4 p-0">
        {contactSocialLinks(content.socialLinks).map(({ label, href, icon }, index) =>
          <ContactTile key={href + index} label={label} url={href} kind={icon} />)}
        {details.map(({ key, label }) => <ContactTile key={key} label={content[key] ?? label} kind={key === 'email' ? 'email' : 'link'} />)}
        {!details.length && !content.socialLinks.length && <li className="text-sm text-white/60">راه ارتباطی ثبت نشده است.</li>}
      </ul>}
    </section>
  </div>;
}

function ContactTile({ label, kind, url }: { label: string; kind: 'instagram' | 'telegram' | 'email' | 'link'; url?: string }) {
  return <li className="grid min-h-25 w-38 max-w-full place-items-center gap-3 rounded-xl border border-white/20 bg-linear-to-br from-white/10 to-transparent px-3 py-4 text-center text-xs">
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7 text-[#9747ff]" fill="none" stroke="currentColor" strokeWidth="1.7">
      {kind === 'instagram' ? <><rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="18" cy="6" r="1" /></>
        : kind === 'telegram' ? <path d="m3 10 18-7-4 18-5-5-3 3 1-6 7-6-9 5z" fill="currentColor" />
          : kind === 'email' ? <><rect x="2" y="4" width="20" height="16" rx="3" /><path d="m3 6 9 7 9-7" /></>
            : <path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m3 1 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0" />}
    </svg>
    <bdi className="max-w-full wrap-anywhere">{url && /^https?:\/\//i.test(url) ? <a className="hover:underline" href={url}>{label}</a> : label}</bdi>
  </li>;
}
