'use client';

import Image from 'next/image';
import { useId, useRef, useState, useTransition } from 'react';
import { Icon } from '../../components/icon';
import type { AboutContent, AboutFeature, AboutSlot } from '../../lib/server/api';
import { saveAbout, uploadAboutAsset } from './actions';

const slots = ['banner', 'introduction', 'features'] as const;
const slotLabels = { banner: 'بنر', introduction: 'تصویر معرفی', features: 'تصویر ویژگی‌ها' } as const;
const iconLabels = { devices: 'دستگاه‌ها', speed: 'سرعت', quality: 'کیفیت' } as const;
const featurePaths = {
  devices: 'M5 21V8a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v5M5 21h14M5 21l-3 4v2h17M2 25h17M22 13h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2V15a2 2 0 0 1 2-2z',
  speed: 'M16 3h10l-7 10h7L10 29l4-12H7l9-14Z',
  quality: 'M13 26H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h19a3 3 0 0 1 3 3v6M12 3v7l3-2 3 2V3M27 21a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.7 4.3 4 4m-11-8.3 1.8 1.8 3.2-3.5',
} as const;
const panel = 'rounded-2xl bg-[#181818] p-4 sm:p-6 lg:p-10';
const editButton = 'cursor-pointer rounded-lg border border-white/60 bg-transparent px-3 py-2 text-sm hover:bg-white/10';
const primary = 'cursor-pointer rounded-lg border-0 bg-[#702bc7] px-5 py-3 text-sm text-white hover:bg-[#8234df] disabled:cursor-wait disabled:opacity-50';
const field = 'w-full min-w-0 rounded-lg border border-white/15 bg-[#212121] px-3 py-2 text-white';
const editedDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tehran',
});
const editedTime = new Intl.DateTimeFormat('fa-IR', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tehran',
});

function EditLabel() {
  return <span className="inline-flex items-center gap-1.5">
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor"
      strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 16 11-11a2 2 0 0 1 3 3L7 19H4z M11 19h9" />
    </svg>
    ویرایش
  </span>;
}

function AssetCard({ slot, index, url }: { slot: AboutSlot; index: number; url?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [filename, setFilename] = useState('');
  const [revision, setRevision] = useState(0);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  return <article className="min-h-50 min-w-0 rounded-2xl bg-[#212121] p-4 lg:p-6">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-medium">فایل {index + 1}</h3>
      <button ref={editTrigger} type="button" className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-lg border border-white/85 bg-transparent px-2.5 hover:bg-white/10"
        aria-haspopup="dialog" onClick={() => {
          setSaved(false);
          dialog.current?.showModal();
        }}><span className="text-xs"><EditLabel /></span></button>
    </header>
    {url ? <div className="mt-6 flex min-h-16 min-w-0 flex-wrap items-center justify-end gap-4">
      <div className="grid gap-3 text-xs" dir="ltr">
        <span className="text-sm text-[#a48ae6]">SVG</span>
        {dimensions && <span>{dimensions.width}px × {dimensions.height}px</span>}
      </div>
      <Image key={revision} src={url} alt={slotLabels[slot]} width={200} height={80} unoptimized
        className={slot === 'banner' ? 'h-16 w-auto max-w-full rounded-xl object-contain' : 'h-20 w-auto max-w-full object-contain'}
        onLoad={({ currentTarget }) => {
          const { naturalWidth: width, naturalHeight: height } = currentTarget;
          if (width && height) setDimensions({ width, height });
        }}
        onError={() => setDimensions(null)} />
    </div> : <p className="mt-6 text-xs text-white/60">تصویری ثبت نشده است.</p>}
    <dialog ref={dialog} dir="rtl" aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-116 overflow-y-auto rounded-2xl border-0 bg-[#181818] p-0 text-white backdrop:bg-black/65"
      onCancel={event => { if (pending) event.preventDefault(); }}
      onClose={() => {
        if (fileInput.current) fileInput.current.value = '';
        setFilename('');
        setError('');
        editTrigger.current?.focus();
      }}>
      <form className="relative grid justify-items-center px-5 pt-11 pb-6 text-center sm:px-12.5 sm:pt-14 sm:pb-8"
        onSubmit={event => {
          event.preventDefault();
          if (pending || !filename) return;
          const data = new FormData(event.currentTarget);
          setError('');
          startTransition(async () => {
            const message = await uploadAboutAsset(slot, data);
            if (message) setError(message);
            else {
              setDimensions(null);
              setRevision(value => value + 1);
              setSaved(true);
              dialog.current?.close();
            }
          });
        }}>
        <button type="button" aria-label="بستن" disabled={pending} onClick={() => dialog.current?.close()}
          className="absolute inset-e-5 top-5 grid size-9 place-items-center rounded-md border-0 bg-transparent hover:bg-white/10">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="m4 4 16 16M20 4 4 20" />
          </svg>
        </button>
        <svg aria-hidden="true" viewBox="0 0 44 40" className="h-10 w-11 text-[#9873e7]" fill="none"
          stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M27 8H5a3 3 0 0 0-3 3v24a3 3 0 0 0 3 3h33a3 3 0 0 0 3-3V15M36 3v10m-5-5h10M2 29l11-10a4 4 0 0 1 5 0l10 9m-5-5 6-5a3 3 0 0 1 4 0l8 8" />
          <circle cx="26" cy="16" r="1.2" fill="currentColor" stroke="none" />
        </svg>
        <div className="mt-4">
          <h2 id={titleId}><span className="text-lg font-medium">عکس جدید را <span className="text-[#9c79ff]">انتخاب کنید</span></span></h2>
        </div>
        {dimensions && <div className="mt-3 text-xs" dir="ltr">{dimensions.width}px × {dimensions.height}px</div>}
        <span className="mt-4 text-sm text-white/65">SVG</span>
        <input ref={fileInput} type="file" name="asset" accept=".svg,image/svg+xml" hidden
          onChange={event => {
            setFilename(event.currentTarget.files?.[0]?.name ?? '');
            setError('');
          }} />
        <button type="button" disabled={pending} onClick={() => fileInput.current?.click()}
          className="mt-5 inline-flex min-h-16 min-w-44 items-center justify-center gap-3 rounded-full border border-[#7947f8] bg-[#171326] px-5 hover:bg-[#251b3c]">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M8 3h6l6 6v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Zm6 0v4a2 2 0 0 0 2 2h4" />
          </svg>
          انتخاب فایل
        </button>
        {filename && <bdi className="mt-3 max-w-full wrap-anywhere text-sm text-white/75">{filename}</bdi>}
        {error && <span role="alert" className="mt-3 text-sm text-red-300">{error}</span>}
        <div className="mt-8 grid w-full grid-cols-2 gap-3 sm:mt-12 sm:gap-8">
          <button type="button" disabled={pending} onClick={() => dialog.current?.close()}
            className="min-h-10 rounded-lg border-0 bg-[#292929] px-2 text-sm hover:bg-[#353535] sm:min-h-15.25">انصراف</button>
          <button type="submit" disabled={pending || !filename}
            className="min-h-10 rounded-lg border-0 bg-[#5530e5] px-2 text-sm enabled:hover:bg-[#653cf1] disabled:text-white/70 sm:min-h-15.25">
            {pending ? 'در حال بارگذاری…' : 'ذخیره تغییرات'}
          </button>
        </div>
      </form>
    </dialog>
    {saved && <p role="status" className="mt-3 text-sm text-green-300">تصویر منتشر شد.</p>}
  </article>;
}

export function AboutEditor({ initial, assets, hasContent, lastEditedAt }: {
  initial: AboutContent; assets: Partial<Record<AboutSlot, string>>; hasContent: boolean;
  lastEditedAt?: string | null;
}) {
  const [content, setContent] = useState(initial);
  const [editingIntro, setEditingIntro] = useState(false);
  const [editingFeatures, setEditingFeatures] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const edited = lastEditedAt ? new Date(lastEditedAt) : null;

  const addableIcon = (Object.keys(iconLabels) as AboutFeature['icon'][])
    .find(icon => !content.features.items.some(item => item.icon === icon));

  function updateIntroduction(change: Partial<AboutContent['introduction']>) {
    setContent(current => ({ ...current, introduction: { ...current.introduction, ...change } }));
  }

  function updateFeatures(change: Partial<AboutContent['features']>) {
    setContent(current => ({ ...current, features: { ...current.features, ...change } }));
  }

  function updateFeature(index: number, change: Partial<AboutFeature>) {
    updateFeatures({ items: content.features.items.map((item, position) => position === index ? { ...item, ...change } : item) });
  }

  return <div className="grid gap-6 lg:gap-10">
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#181818] p-4 sm:px-8 sm:py-7">
      <button type="button" className={primary} disabled={pending} onClick={() => {
        setNotice(null);
        startTransition(async () => {
          const message = await saveAbout(content);
          setNotice(message ? { error: true, text: message } : { error: false, text: 'تغییرات منتشر شد.' });
        });
      }}><span className="flex items-center gap-2"><Icon name="add" />
        {pending ? 'در حال ثبت…' : 'ثبت تغییرات و انتشار'}
      </span></button>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:gap-x-8">
        <span className="rounded-full border border-white/65 px-4 py-2">
          {hasContent || Object.values(assets).some(Boolean) || notice?.error === false ? 'منتشر شده' : 'محتوای ثبت‌شده‌ای وجود ندارد'}
        </span>
        {edited && Number.isFinite(edited.valueOf()) && <time dateTime={edited.toISOString()} className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:gap-x-7">
          <span>آخرین ویرایش :</span>
          <bdi>{editedDate.format(edited)}</bdi>
          <span>ساعت <bdi>{editedTime.format(edited)}</bdi></span>
        </time>}
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={'basis-full text-sm ' + (notice.error ? 'text-red-300' : 'text-green-300')}>
        {notice.text}
      </p>}
    </div>
    <section aria-labelledby="about-images" className={panel + ' grid gap-7 lg:gap-11'}>
      <h2 id="about-images" className="flex items-center gap-3">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3"
          strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0 text-white">
          <rect x="2.5" y="2.5" width="19" height="19" rx="1" />
          <path d="m6 17 3-4 2.5 2.5 3.5-5 3 6.5z" fill="currentColor" stroke="none" />
        </svg>
        <span className="text-lg font-medium">عکس صفحه</span>
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
        {slots.map((slot, index) => <AssetCard key={slot} slot={slot} index={index} url={assets[slot]} />)}
      </div>
    </section>
    <section aria-labelledby="about-introduction" className={panel}>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h2 id="about-introduction" className="m-0 flex items-center gap-2 text-base font-medium"><Icon name="info" />
          {content.introduction.heading || 'درباره ما'}
        </h2>
        <button type="button" className={editButton} aria-expanded={editingIntro}
          onClick={() => setEditingIntro(open => !open)}><EditLabel /></button>
      </header>
      {editingIntro ? <div className="grid gap-4">
        <label className="grid gap-2 text-sm">عنوان
          <input className={field} maxLength={120} value={content.introduction.heading}
            onChange={event => updateIntroduction({ heading: event.target.value })} />
        </label>
        <label className="grid gap-2 text-sm">متن معرفی
          <textarea className={field} rows={5} maxLength={20000} value={content.introduction.body}
            onChange={event => updateIntroduction({ body: event.target.value })} />
        </label>
      </div> : <p className="m-0 min-h-36 whitespace-pre-wrap wrap-break-word rounded-xl bg-[#212121] p-5 text-sm leading-loose">
        {content.introduction.body || 'متنی ثبت نشده است.'}
      </p>}
    </section>
    <section aria-labelledby="about-features" className={panel}>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h2 id="about-features" className="m-0 flex items-center gap-2 text-base font-medium"><Icon name="cinema" />
          {content.features.heading || 'چرا سین پلاس'}
        </h2>
        <button type="button" className={editButton} aria-expanded={editingFeatures}
          onClick={() => setEditingFeatures(open => !open)}><EditLabel /></button>
      </header>
      {editingFeatures ? <div className="grid gap-4">
        <label className="grid gap-2 text-sm">عنوان بخش
          <input className={field} maxLength={120} value={content.features.heading}
            onChange={event => updateFeatures({ heading: event.target.value })} />
        </label>
        {content.features.items.map((item, index) => <fieldset key={index} className="grid gap-3 rounded-xl border border-white/15 p-4">
          <legend className="px-2 text-sm">ویژگی {index + 1}</legend>
          <label className="grid gap-2 text-sm">آیکون
            <span className="relative block">
              <select className={field + ' cursor-pointer appearance-none pe-11'} value={item.icon} onChange={event => {
                const icon = event.target.value;
                if (icon === 'devices' || icon === 'speed' || icon === 'quality') updateFeature(index, { icon });
              }}>{(Object.keys(iconLabels) as AboutFeature['icon'][]).map(icon =>
                <option key={icon} value={icon} disabled={item.icon !== icon && content.features.items.some(feature => feature.icon === icon)}>
                  {iconLabels[icon]}
                </option>)}</select>
              <span aria-hidden="true" className="pointer-events-none absolute inset-e-3 top-1/2 -translate-y-1/2 -rotate-90 scale-75">
                <Icon name="chevron" />
              </span>
            </span>
          </label>
          <label className="grid gap-2 text-sm">عنوان
            <input className={field} maxLength={120} value={item.title}
              onChange={event => updateFeature(index, { title: event.target.value })} />
          </label>
          <label className="grid gap-2 text-sm">توضیحات
            <input className={field} maxLength={240} value={item.description}
              onChange={event => updateFeature(index, { description: event.target.value })} />
          </label>
          <button type="button" className={editButton + ' justify-self-start'}
            onClick={() => updateFeatures({ items: content.features.items.filter((_, position) => position !== index) })}>حذف ویژگی</button>
        </fieldset>)}
        {addableIcon && content.features.items.length < 3 && <button type="button" className={editButton + ' justify-self-start'}
          onClick={() => updateFeatures({ items: [...content.features.items, { icon: addableIcon, title: '', description: '' }] })}>افزودن ویژگی</button>}
      </div> : content.features.items.length ? <ul className="mx-auto grid max-w-2xl list-none gap-5 p-0 text-center sm:auto-cols-fr sm:grid-flow-col sm:gap-0">
        {content.features.items.map(item => <li key={item.icon} className="relative min-w-0 px-4 sm:not-last:after:absolute sm:not-last:after:inset-e-0 sm:not-last:after:top-9 sm:not-last:after:h-10 sm:not-last:after:w-1 sm:not-last:after:rounded-full sm:not-last:after:bg-white/35">
          <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.6"
            strokeLinecap="round" strokeLinejoin="round" className="mx-auto size-8 text-[#9747ff]"><path d={featurePaths[item.icon]} /></svg>
          {item.title && <p className="mt-4 text-sm">{item.title}</p>}
          {item.description && <p className="mt-2 text-xs leading-relaxed text-white/70">{item.description}</p>}
        </li>)}
      </ul> : <p className="text-sm text-white/65">ویژگی‌ای ثبت نشده است.</p>}
    </section>
  </div>;
}
