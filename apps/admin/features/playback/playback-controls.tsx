import type { Ref } from 'react';
import { playbackQualities, type PlaybackQuality } from '../../../../shared/playback-settings';

type Source = { quality: number; url: string; edition: string };
export type PreviewMedia = { sources: Source[]; issue: string };

export const colors = [
  { name: 'سفید', value: '#ffffff' }, { name: 'قرمز', value: '#bc2226' },
  { name: 'بنفش', value: '#7752ed' }, { name: 'نارنجی', value: '#ffad34' },
];
export const sizes = ['کوچک', 'متوسط', 'بزرگ'];

export const qualityOptions = playbackQualities.map(quality => ({ value: String(quality), label: quality + 'p' }));

export function previewSource(sources: Source[], quality: PlaybackQuality) {
  return sources.find(item => item.quality === quality) ?? [...sources].sort((a, b) => b.quality - a.quality)[0];
}

const playbackIcons = {
  back: 'M20 12H4m7 7-7-7 7-7',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  gear: 'M10 3h4l.5 2.4 2 .9 2.1-1 2.1 3.5-1.6 1.8v2.8l1.6 1.8-2.1 3.5-2.1-1-2 .9L14 21h-4l-.5-2.4-2-.9-2.1 1-2.1-3.5 1.6-1.8V10L3.3 8.8l2.1-3.5 2.1 1 2-.9L10 3zM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  play: 'm8 5 12 7-12 7Z', pause: 'M9 5v14m6-14v14',
  volume: 'M11 5 6 9H3v6h3l5 4V5m4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  mute: 'M11 5 6 9H3v6h3l5 4V5m5 4 6 6m0-6-6 6',
  fullscreen: 'M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m12-6v4a2 2 0 0 1-2 2h-4',
  episodes: 'M8 3h13v13m-3 2V6H5v8m4 5h9M5 16v6m-3-3h6',
  plus: 'M12 4v16M4 12h16',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M5 6h14M5 18h14M12 2c-5 5-5 15 0 20m0-20c5 5 5 15 0 20',
  type: 'm2 20 7-16 7 16M5 14h8m8 6v-6m0 3a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  palette: 'M12 3a9 9 0 0 0 0 18h1.5c2 0 2-2 1-3s0-3 2-3H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9Z M7.5 12h.1m1-4h.1m4-1h.1m4 2h.1',
  chevron: 'm5 9 7 7 7-7',
};

export function PlaybackIcon({ name }: { name: keyof typeof playbackIcons | 'hq' }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 sm:size-6" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {name === 'hq' ? <>
      <rect x="2" y="3" width="20" height="18" rx="2" fill="currentColor" stroke="none" />
      <path d="M6.5 9v6m4-6v6m-4-3h4m7.5 2V9h-4v5h4l1 2" stroke="#181818" strokeWidth="1.5" />
    </> : <path d={playbackIcons[name]} fill={name === 'play' ? 'currentColor' : undefined} />}
  </svg>;
}

export function PlaybackSetting({ label, value, onChange, options, icon, swatch, inputRef, className = 'text-xs' }: {
  label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[];
  icon?: 'hq'; swatch?: string; inputRef?: Ref<HTMLSelectElement>; className?: string;
}) {
  return <label className={'grid min-w-0 gap-4 ' + className}>
    <span className="flex items-center gap-2">{icon && <PlaybackIcon name={icon} />}{label}</span>
    <span className="relative">
      <select ref={inputRef} value={value} onChange={event => onChange(event.target.value)}
        className={'h-14 w-full cursor-pointer appearance-none rounded-[10px] border-0 bg-[#212121] ps-4 pe-12 text-start text-base leading-normal font-[inherit] ' + (swatch ? 'text-transparent forced-colors:ps-12' : 'text-white')}>
        {options.map(item => <option className="bg-[#212121] text-white" key={item.value} value={item.value}>{item.label}</option>)}
      </select>
      {swatch && <span className="pointer-events-none absolute inset-s-4 top-1/2 size-6 -translate-y-1/2 rounded-full" style={{ backgroundColor: swatch }} />}
      <span className="pointer-events-none absolute inset-e-5 top-1/2 -translate-y-1/2 text-[#e5e5e5] [&>svg]:size-5"><PlaybackIcon name="chevron" /></span>
    </span>
  </label>;
}
