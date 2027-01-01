import { useRef, type ReactNode } from 'react';
import { playbackQualities, type PlaybackQuality } from '../../../../shared/playback-settings';
import { FormHeading, FormIcon, inset } from './metadata-fields';
import { fileError, type Files, type FileSlot } from './media-upload';

export const fileLabels: Record<FileSlot, string> = {
  trailer: 'تریلر', video: 'آپلود ویدیو', backdrop: 'پس‌زمینه', poster: 'پوستر', subtitle: 'زیرنویس فارسی',
};
const specs = {
  trailer: { icon: 'play', formats: 'MP4', accept: 'video/mp4,.mp4', change: 'تغییر تریلر' },
  video: { icon: 'video', formats: 'MP4 · MKV', accept: '.mp4,.mkv,video/mp4,video/x-matroska', change: 'تغییر ویدیو' },
  backdrop: { icon: 'photo', formats: 'JPG · WebP · PNG', accept: 'image/jpeg,image/webp,image/png', change: 'تغییر عکس', size: '1440px × 916px' },
  poster: { icon: 'photo', formats: 'JPG · WebP · PNG', accept: 'image/jpeg,image/webp,image/png', change: 'تغییر پوستر', size: '424px × 574px' },
  subtitle: { icon: 'upload', formats: 'SRT · UTF-8', accept: '.srt', change: 'تغییر زیرنویس' },
} as const;

function UploadCard({ slot, file, onFile, done, error }: {
  slot: FileSlot; file?: File; onFile: (slot: FileSlot, file: File | undefined) => void; done: boolean; error?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const spec = specs[slot];
  return <div className="grid min-w-0 content-start gap-4">
    <div className="grid min-h-56 content-center justify-items-center gap-3 rounded-xl bg-[#282828] p-4 text-center">
      <FormIcon name={spec.icon} className="size-8" />
      <p className="text-base font-medium">{fileLabels[slot]}</p>
      <p dir="ltr" className="text-sm text-white/60">{spec.formats}</p>
      {'size' in spec && <p dir="ltr" className="text-xs">{spec.size}</p>}
      <input ref={input} hidden type="file" accept={spec.accept} onChange={event => {
        const chosen = event.target.files?.[0];
        if (chosen) onFile(slot, chosen);
        event.target.value = '';
      }} />
      <button type="button" aria-label={'انتخاب فایل ' + fileLabels[slot]} onClick={() => input.current?.click()}
        className="cursor-pointer rounded-full border border-white/85 bg-transparent px-5 py-2 text-xs">
        انتخاب فایل
      </button>
      {file && <div className="flex max-w-full items-center gap-2 text-xs">
        <bdi className="min-w-0 wrap-anywhere">{file.name}</bdi>
        {!done && <button type="button" aria-label={'برداشتن فایل ' + fileLabels[slot]} onClick={() => onFile(slot, undefined)}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-white/10">
          <FormIcon name="close" className="size-4" />
        </button>}
      </div>}
      {done && <span className="text-xs text-green-300" role="status">فایل ثبت شد.</span>}
      {error && <p className="text-xs text-red-300" role="alert">{error}</p>}
    </div>
    <button type="button" onClick={() => input.current?.click()}
      className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#702bc7] px-3 text-base">
      <FormIcon name="edit" />{spec.change}
    </button>
  </div>;
}

export function MediaFields({ dubbed, access, onAccess, files, done, onFile, errors, children, episodeFields, qualities, onQuality }: {
  dubbed: boolean; access: 'free' | 'subscription'; onAccess: (value: 'free' | 'subscription') => void;
  files: Files; done: Partial<Record<FileSlot, boolean>>; onFile: (slot: FileSlot, file: File | undefined) => void;
  errors: Partial<Record<FileSlot, string>>; children: ReactNode; episodeFields?: ReactNode;
  qualities: PlaybackQuality[]; onQuality: (quality: PlaybackQuality) => void;
}) {
  const renderCard = (slot: FileSlot) => <UploadCard key={slot} slot={slot} file={files[slot]}
    onFile={onFile} done={done[slot] ?? false} error={errors[slot] ?? (files[slot] ? fileError(slot, files[slot]) ?? undefined : undefined)} />;
  const cards = 'grid w-full min-w-0 gap-5 sm:grid-cols-2 sm:gap-8 lg:ms-auto lg:max-w-[53%]';
  return <>
    <section className="grid gap-5">
      <FormHeading icon="toggle">دسترسی ویژه و کیفیت‌های آپلودی</FormHeading>
      <div className="grid min-w-0 items-end gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.75fr)]">
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
          <legend className="mb-3">دسترسی ویژه</legend>
          <div className="grid w-full max-w-64 grid-cols-2 gap-1 rounded-xl bg-[#151515]">
            <button type="button" aria-pressed={access === 'free'} onClick={() => onAccess('free')}
              className="min-h-14 min-w-0 cursor-pointer rounded-xl border-0 bg-transparent px-3 aria-pressed:bg-[#702bc7]">همه</button>
            <button type="button" aria-pressed={access === 'subscription'} onClick={() => onAccess('subscription')}
              className="min-h-14 min-w-0 cursor-pointer rounded-xl border-0 bg-transparent px-3 aria-pressed:bg-[#702bc7]">کاربران ویژه</button>
          </div>
        </fieldset>
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="mb-4 p-0 lg:mb-5">کیفیت آپلود شده</legend>
          <div className="grid grid-cols-3 gap-2 sm:gap-5 lg:gap-7">
            {[...playbackQualities].reverse().map(quality => <button key={quality} type="button"
              aria-pressed={qualities.includes(quality)} disabled={done.video} onClick={() => onQuality(quality)}
              className="group flex min-h-14 min-w-0 items-center justify-center gap-1.5 rounded-lg border-0 bg-[#212121] px-1 text-sm font-medium font-[Arial,sans-serif] enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a879ee]" dir="ltr">
              <svg viewBox="0 0 16 16" aria-hidden="true"
                className="size-3.5 shrink-0 fill-none stroke-white/90 group-enabled:group-hover:stroke-[#a879ee] group-aria-pressed:fill-[#702bc7] group-aria-pressed:stroke-[#702bc7]">
                <circle cx="8" cy="8" r="7" strokeWidth="1.5" />
                {qualities.includes(quality) && <path d="m4.5 8 2.3 2.3 4.7-4.6"
                  fill="none" stroke="#181818" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />}
              </svg>
              <span className=" font-['Western_Digits',IRANYekan,Tahoma,sans-serif]">{quality}p</span>
            </button>)}
          </div>
          {done.video && <p className="mt-3 text-xs text-white/70" role="status">ویدیو ثبت شد. آماده‌سازی کیفیت‌ها جداگانه انجام می‌شود.</p>}
        </fieldset>
      </div>
    </section>
    {children}
    <div className="grid gap-6 sm:gap-8">
      <FormHeading icon="upload">آپلود محتوا</FormHeading>
      <section className={inset + ' grid gap-6'}>
        <FormHeading icon="video">ویدیو</FormHeading>
        <div className={cards}>
          {renderCard('trailer')}
          {renderCard('video')}
          {files.video && !dubbed && renderCard('subtitle')}
        </div>
        {episodeFields}
      </section>
      <section className={inset + ' grid gap-6'}>
        <FormHeading icon="photo">عکس و پوستر</FormHeading>
        <div className={cards}>{renderCard('backdrop')}{renderCard('poster')}</div>
      </section>
    </div>
  </>;
}
