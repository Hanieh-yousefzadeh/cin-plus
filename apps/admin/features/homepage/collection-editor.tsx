'use client';

import { useEffect, useRef, useState, useTransition, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { BridgertonBanner } from '../../../web/features/homepage/bridgerton-banner';
import { CollectionBanner } from '../../../web/features/homepage/collection-banner';
import { Icon } from '../../components/icon';
import { setHomepageCollectionBannerVisibility, uploadHomepageCollectionBanner } from './actions';
import {
  bannerAccept, bannerFileLimit, collectionBannerDisplay, collectionBannerSettings, compareBannerDimensions, getBannerFormat,
  validateBannerFile, type CollectionBannerSlug
} from './collection-banner-settings';
import { HomepageCheckbox, HomepageDeleteControl, useHomepageSelection } from './homepage-selection';
import cardStyles from './collection-banner-card.module.css';

type Banner = {
  id: string;
  slug: CollectionBannerSlug;
  revision: number;
  title: string;
  visible: boolean;
  image?: string;
};

type Inspection =
  | { status: 'error'; message: string }
  | { status: 'loading'; url: string }
  | { status: 'ready'; url: string; width: number; height: number; format: string; bytes: number };

const publicBanners = { marvel: CollectionBanner, bridgerton: BridgertonBanner } satisfies Record<CollectionBannerSlug,
  (props: { image?: string; preview?: boolean }) => ReactNode>;
const fileErrors = {
  format: 'فقط تصویر JPEG، PNG یا WebP قابل بارگذاری است.',
  empty: 'فایل انتخاب‌شده خالی است.',
  size: 'حجم فایل نباید بیشتر از ۵ مگابایت باشد.',
};
const number = new Intl.NumberFormat('fa-IR');

const button = 'rounded-lg border border-white/20 bg-transparent px-3 py-2 hover:bg-white/10 disabled:opacity-40';
const primary = 'rounded-xl border-0 bg-[#702bc7] px-4 py-3 text-white hover:bg-[#8234df] disabled:opacity-50';

function PublicBannerPreview({ slug, image, onError }: { slug: CollectionBannerSlug; image: string; onError?: () => void }) {
  const Preview = publicBanners[slug];
  return <div inert className="isolate min-w-0 overflow-clip" onErrorCapture={onError}>
    <Preview image={image} />
  </div>;
}

function BannerCard({ banner, checked, disabled, showPreview, onChange }: {
  banner: Banner; checked: boolean; disabled: boolean; showPreview: boolean; onChange: (checked: boolean) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [uploadedRatio, setUploadedRatio] = useState<number>();
  const Preview = publicBanners[banner.slug];
  const settings = collectionBannerSettings[banner.slug];
  const { width, marvel } = collectionBannerDisplay;
  const defaultRatio = settings.ratioWidth / settings.ratioHeight;
  const image = failed ? undefined : banner.image;
  const ratio = image ? uploadedRatio : defaultRatio;

  return <li className="grid min-w-0 grid-rows-[auto_1fr] gap-2 rounded-xl border border-white/15 px-3 py-4 sm:px-4">
    <div className={cardStyles.preview} inert>
      {showPreview && <div className={cardStyles[banner.slug]}
        style={banner.slug === 'bridgerton' ? { '--artwork-ratio': ratio ?? defaultRatio } as CSSProperties : undefined}
        onErrorCapture={image ? () => setFailed(true) : undefined}
        onLoadCapture={event => {
          if (banner.slug === 'bridgerton' && image && event.target instanceof HTMLImageElement && event.target.naturalHeight) {
            setUploadedRatio(event.target.naturalWidth / event.target.naturalHeight);
          }
        }}>
        <Preview image={image} preview />
      </div>}
    </div>
    <div className="grid content-start gap-1 px-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <HomepageCheckbox title={banner.title} checked={checked} disabled={disabled} onChange={onChange} />
        <h3 className="m-0 text-sm font-medium">{banner.title}</h3>
      </div>
      <p className="text-xs leading-relaxed text-white/65">
        اندازه نمایش <bdi dir="ltr">{banner.slug === 'marvel'
          ? `${width} × ${marvel.characterHeight} px`
          : `${width} × ${Math.round(width / (ratio ?? defaultRatio))} px`}</bdi>
      </p>
    </div>
  </li>;
}

function UploadDetails({ settings, inspection }: {
  settings: (typeof collectionBannerSettings)[CollectionBannerSlug];
  inspection: Extract<Inspection, { status: 'ready' }>;
}) {
  const { width, height, format, bytes } = inspection;
  const { sizeDiffers, ratioDiffers, belowRecommended } = compareBannerDimensions(settings, width, height);
  return <div role="status" className="grid gap-2 text-sm">
    <p>فایل انتخاب‌شده · <bdi dir="ltr">{width} × {height} px</bdi> · {format} · {number.format(bytes)} بایت</p>
    {sizeDiffers && <p className="text-amber-300">ابعاد تصویر با اندازهٔ پیشنهادی متفاوت است.
      {belowRecommended && ' تصویر ممکن است روی نمایشگرهای با وضوح بالا تار دیده شود.'}</p>}
    {ratioDiffers && <p className="text-amber-300">نسبت تصویر با نسبت پیشنهادی متفاوت است. {settings.placement === 'overlay'
      ? 'ممکن است در اطراف تصویر فضای خالی دیده شود.'
      : 'ارتفاع بنر در صفحهٔ اصلی تغییر می‌کند و متن ممکن است روی بخش دیگری از تصویر قرار بگیرد.'}</p>}
    <p className="text-white/70">در صفحهٔ اصلی تصویر با نسبت اصلی و بدون برش نمایش داده می‌شود.</p>
  </div>;
}

export function CollectionEditor({ collections }: { collections: Banner[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const selection = useHomepageSelection();
  const [selectedId, setSelectedId] = useState('');
  const [notice, setNotice] = useState<string>();
  const [inspection, setInspection] = useState<Inspection>();
  const [filename, setFilename] = useState('');
  const [pending, run] = useTransition();
  const selected = collections.find(banner => banner.id === selectedId);
  const settings = selected ? collectionBannerSettings[selected.slug] : undefined;
  const inspectedUrl = inspection && 'url' in inspection ? inspection.url : undefined;
  const visible = collections.filter(banner => banner.visible);
  const selectedBanners = visible.filter(banner => selection.ids.includes(banner.id));

  useEffect(() => {
    if (inspectedUrl) return () => URL.revokeObjectURL(inspectedUrl);
  }, [inspectedUrl]);

  async function inspect(file: File | undefined) {
    setNotice(undefined);
    setFilename(file?.name ?? '');
    if (!file) { setInspection(undefined); return; }
    const error = validateBannerFile(file);
    if (error) { setInspection({ status: 'error', message: fileErrors[error] }); return; }
    const format = getBannerFormat(file.type);
    if (!format) return;
    const url = URL.createObjectURL(file);
    setInspection({ status: 'loading', url });
    const image = new window.Image();
    image.src = url;
    let result: Inspection;
    try {
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Image dimensions unavailable');
      result = { status: 'ready', url, width: image.naturalWidth, height: image.naturalHeight, format, bytes: file.size };
    } catch {
      URL.revokeObjectURL(url);
      result = { status: 'error', message: 'تصویر انتخاب‌شده قابل خواندن نیست.' };
    }
    setInspection(current => current?.status === 'loading' && current.url === url ? result : current);
  }

  function open() {
    setSelectedId(collections.find(banner => !banner.visible)?.id ?? collections[0]?.id ?? '');
    setNotice(undefined);
    dialog.current?.showModal();
  }

  async function removeBanners(ids: string[]) {
    const removed: string[] = [];
    const failures: string[] = [];
    for (const banner of selectedBanners.filter(item => ids.includes(item.id))) {
      const result = await setHomepageCollectionBannerVisibility(banner.id, banner.revision, false);
      if (result.error) failures.push(banner.title + ' — ' + result.error);
      else removed.push(banner.id);
    }
    selection.clear(removed);
    return failures.length ? failures.join(' ') : null;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || pending) return;
    const form = new FormData(event.currentTarget);
    const file = form.get('banner');
    const uploading = file instanceof File && file.size > 0;
    if ((inspection && inspection.status !== 'ready') || (uploading && inspection?.status !== 'ready')) return;
    if (selected.visible && !uploading) {
      setNotice('یک تصویر برای جایگزینی بنر انتخاب کنید.');
      return;
    }

    setNotice(undefined);
    run(async () => {
      if (uploading) {
        const result = await uploadHomepageCollectionBanner(selected.id, form);
        if ('error' in result) {
          setNotice(result.error);
          return;
        }
      }
      if (!selected.visible) {
        const result = await setHomepageCollectionBannerVisibility(selected.id, selected.revision + Number(uploading), true);
        if (result.error) {
          setNotice(uploading ? 'تصویر ذخیره شد، اما نمایش بنر فعال نشد. ' + result.error : result.error);
          return;
        }
      }
      dialog.current?.close();
    });
  }

  return <section aria-labelledby="homepage-collections-heading" className="grid w-full min-w-0 grid-cols-1 gap-6 px-4 sm:px-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="homepage-collections-heading">بنر کالکشن</h2>
      <div className="flex flex-wrap items-center gap-2">
        <HomepageDeleteControl items={selectedBanners} disabled={pending} addButton={add} onConfirm={removeBanners} />
        <button ref={add} type="button" className={primary + ' inline-flex items-center gap-2'} disabled={!collections.length || pending}
          aria-haspopup="dialog" onClick={open}><Icon name="add" /> افزودن محتوا</button>
      </div>
    </header>
    {visible.length > 0 ? <ul className="my-0 me-auto ms-0 grid w-full max-w-240 min-w-0 list-none grid-cols-1 gap-4 p-0 lg:grid-cols-2">
      {visible.map(banner => <BannerCard key={banner.id + ':' + banner.revision} banner={banner}
        checked={selection.ids.includes(banner.id)} disabled={pending}
        showPreview={selectedId !== banner.id || inspection?.status !== 'ready'}
        onChange={checked => selection.toggle(banner.id, checked)} />)}
    </ul> : <p className="text-sm text-white/65">بنری برای نمایش وجود ندارد.</p>}

    <dialog ref={dialog} aria-labelledby="collection-banner-dialog-heading"
      className={'m-auto max-h-[85dvh] w-[calc(100%-2rem)] overflow-auto rounded-2xl border border-white/15 bg-[#181818] p-5 text-white backdrop:bg-black/65 ' +
        (inspection?.status === 'ready' ? 'max-w-3xl' : 'max-w-md')}
      onCancel={event => { if (pending) event.preventDefault(); }}
      onClose={() => {
        setSelectedId('');
        setInspection(undefined);
        setFilename('');
        add.current?.focus();
      }}>
      <form onSubmit={submit} className="grid gap-4">
        <div className='flex justify-between'>
          <h2 id="collection-banner-dialog-heading">افزودن بنر کالکشن</h2>
          <button type="button" aria-label="بستن" onClick={() => dialog.current?.close()} className="grid size-9 shrink-0 place-items-center rounded-md border-0 bg-transparent hover:bg-white/10 disabled:opacity-40 text-3xl">×</button>
        </div>
        <label className="grid gap-2">
          مجموعه
          <span className="relative">
            <select className="w-full appearance-none rounded-lg border border-white/20 bg-[#212121] py-2 pe-10 ps-3" value={selectedId} disabled={pending}
              onChange={event => { setSelectedId(event.target.value); setInspection(undefined); setFilename(''); setNotice(undefined); }}>
              {collections.map(banner => <option key={banner.id} value={banner.id}>{banner.title}</option>)}
            </select>
            <svg aria-hidden="true" viewBox="0 0 16 16" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="m3 6 5 5 5-5" />
            </svg>
          </span>
        </label>
        {selected && settings && <div className="grid gap-2 text-sm">
          <span>{selected.visible ? 'تصویر جدید' : 'تصویر جدید (اختیاری)'}</span>
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-stretch gap-2">
            <input key={selected.id} id="collection-banner-image" type="file" name="banner" accept={bannerAccept}
              onChange={event => void inspect(event.currentTarget.files?.[0])} className="peer sr-only"
              aria-describedby="collection-banner-upload-guide" required={selected.visible} disabled={pending} />
            <label htmlFor="collection-banner-image"
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg bg-[#702bc7] px-4 text-white hover:bg-[#8234df] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white peer-disabled:cursor-default peer-disabled:opacity-50">
              انتخاب تصویر
            </label>
            <input type="text" readOnly value={filename} dir="auto" aria-label="نام فایل انتخاب‌شده"
              className="min-w-0 rounded-lg border border-white/20 bg-[#212121] px-3 text-start" />
          </div>
          <span id="collection-banner-upload-guide" className="text-xs leading-relaxed text-white/70">
            اندازهٔ پیشنهادی (عرض × ارتفاع) <bdi dir="ltr">{settings.width} × {settings.height} px</bdi>
            {' · '}نسبت <bdi dir="ltr">{settings.ratioWidth}:{settings.ratioHeight}</bdi>
            <span className="block">JPEG، PNG و WebP · حداکثر {number.format(bannerFileLimit / 1_000_000)} مگابایت</span>
          </span>
        </div>}
        {inspection?.status === 'loading' && <p role="status" className="text-sm">در حال بررسی تصویر…</p>}
        {inspection?.status === 'error' && <p role="alert" className="text-sm text-red-300">{inspection.message}</p>}
        {selected && settings && inspection?.status === 'ready' && <>
          <UploadDetails settings={settings} inspection={inspection} />
          <p className="text-sm">پیش‌نمایش صفحهٔ اصلی</p>
          <PublicBannerPreview slug={selected.slug} image={inspection.url} />
        </>}
        {notice && <p role="alert" className="text-sm text-red-300">{notice}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="submit" className='rounded-xl border-0 bg-[#702bc7] px-4 py-2 text-white hover:bg-[#8234df] disabled:opacity-50'>
            {pending ? 'در حال ذخیره…' : 'ذخیره بنر'}</button>
        </div>
      </form>
    </dialog>
  </section>;
}
