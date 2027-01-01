import type { Quality } from './player-source';

export const control = 'inline-grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#a879ee] disabled:cursor-default disabled:opacity-40 sm:size-8';

export function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}

const playerIcons = {
  'arrow-left': 'm12 19-7-7 7-7M5 12h14',
  settings: 'M10 3h4l.5 2.4 2 .9 2.1-1 2.1 3.5-1.6 1.8v2.8l1.6 1.8-2.1 3.5-2.1-1-2 .9L14 21h-4l-.5-2.4-2-.9-2.1 1-2.1-3.5 1.6-1.8v-2.8L3.3 8.8l2.1-3.5 2.1 1 2-.9L10 3z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  play: 'm8 5 11 7-11 7V5z',
  pause: 'M9 5v14m6-14v14',
  'volume-2': 'M11 5 6 9H3v6h3l5 4V5m4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  'volume-x': 'M11 5 6 9H3v6h3l5 4V5m5 4 6 6m0-6-6 6',
  'picture-in-picture-2': 'M9 19H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3M12 12h10v7H12zm-7-5 5 4M5 11V7h4',
  maximize: 'M9 3H4a1 1 0 0 0-1 1v5m12-6h5a1 1 0 0 1 1 1v5M3 15v5a1 1 0 0 0 1 1h5m12-6v5a1 1 0 0 1-1 1h-5',
  minimize: 'M3 9h5a1 1 0 0 0 1-1V3m6 0v5a1 1 0 0 0 1 1h5M3 15h5a1 1 0 0 1 1 1v5m6 0v-5a1 1 0 0 1 1-1h5',
};

export function PlayerIcon({ name }: { name: keyof typeof playerIcons }) {
  return <svg viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
    <path d={playerIcons[name]} />
  </svg>;
}

export function QualityMenu({ qualities, quality, changeQuality }: {
  qualities: Quality[]; quality: number; changeQuality: (level: number) => void;
}) {
  const options = [{ label: 0, level: -1 }, ...qualities.toSorted((a, b) => b.label - a.label)];
  return <div role="group" aria-label="کیفیت پخش" className="western-digits flex flex-wrap items-center gap-1.5" dir="ltr">
    {options.map(option => <button key={option.level} type="button" aria-pressed={quality === option.level}
      onClick={() => changeQuality(option.level)}
      className="min-h-8 cursor-pointer rounded-md border border-white/30 bg-[#151515] px-2 text-xs hover:text-[#a879ee] focus-visible:outline-2 focus-visible:outline-[#a879ee] aria-pressed:border-[#a879ee] aria-pressed:bg-[#9747ff]/15 aria-pressed:text-[#d4b5ff]">
      {option.label ? option.label + 'p' : 'خودکار'}
    </button>)}
  </div>;
}

export function VolumeControl({ vertical = false, volumeLevel, disabled, onVolumeChange }: {
  vertical?: boolean; volumeLevel: number; disabled: boolean; onVolumeChange: (volume: number) => void;
}) {
  return <label className={vertical ? 'inline-flex w-fit rounded-full bg-[#2b2b2e] p-1.5' : 'flex items-center gap-3 text-sm'}>
    {!vertical && 'صدا'}
    <input aria-label="بلندی صدا" type="range" min="0" max="1" step="0.05" value={volumeLevel}
      disabled={disabled} onChange={event => onVolumeChange(Number(event.target.value))} style={vertical ? { background: `linear-gradient(to top, #9747ff ${volumeLevel * 100}%, #151515 ${volumeLevel * 100}%)` } : undefined}
      className={vertical
        ? 'h-16 w-1.5 cursor-pointer appearance-none rounded-full focus-visible:outline-2 focus-visible:outline-[#a879ee] [direction:rtl] [writing-mode:vertical-lr] [&::-moz-range-thumb]:size-1.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#9747ff] [&::-webkit-slider-thumb]:size-1.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#9747ff]'
        : 'w-24 cursor-pointer accent-[#9747ff]'} />
  </label>;
}
