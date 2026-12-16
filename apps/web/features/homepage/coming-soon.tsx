'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HomeIcon } from '../../components/home-icon';
import type { ComingSoonItem } from './api';
import { Artwork } from './artwork';

const rotationDelay = 6000;
const motionQuery = '(prefers-reduced-motion: reduce)';
const releaseDateFormat = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC', numberingSystem: 'latn',
});

function subscribeToMotion(notify: () => void) {
  const preference = window.matchMedia(motionQuery);
  preference.addEventListener('change', notify);
  return () => preference.removeEventListener('change', notify);
}

export function ComingSoon({ items }: { items: ComingSoonItem[] }) {
  const [selectedId, setSelectedId] = useState(items[0]?.id);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const reducedMotion = useSyncExternalStore(subscribeToMotion, () => window.matchMedia(motionQuery).matches, () => true);
  const active = Math.max(0, items.findIndex(item => item.id === selectedId));
  const nextId = items[(active + 1) % items.length]?.id;

  useEffect(() => {
    if (items.length < 2 || reducedMotion || hovering || focused) return;
    const timer = window.setTimeout(() => setSelectedId(nextId), rotationDelay);
    return () => window.clearTimeout(timer);
  }, [selectedId, nextId, items.length, reducedMotion, hovering, focused]);

  if (!items.length) return null;

  return <section aria-labelledby="coming-soon-heading" lang="fa" dir="rtl"
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHovering(true); }}
    onPointerLeave={() => setHovering(false)}
    onFocus={() => setFocused(true)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    <h2 id="coming-soon-heading" className="mb-6 flex items-center gap-2 text-lg font-medium lg:mb-10 lg:text-xl">
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" className="shrink-0">
        <path d="M4 13V4h16v16h-5M4 8h16M8 2v2m8-2v2M1 18h10m-4-4 4 4-4 4" />
      </svg>
      بزودی
    </h2>
    <div className="grid items-center gap-6 rounded-2xl border border-black bg-[#262231] p-5 lg:mb-20 sm:p-8 lg:grid-cols-[1.05fr_1fr] lg:gap-8 lg:p-12">
      <div className="grid min-w-0">
        {items.map((item, index) => <div key={item.id} aria-hidden={active !== index}
          className={`col-start-1 row-start-1 flex min-w-0 flex-col justify-center gap-4 lg:gap-6 ${active === index ? '' : 'invisible'}`}>
          <h3 className="wrap-anywhere text-xl font-bold lg:text-2xl">
            <bdi>
              {item.title === 'The Beekeeper 2'
                ? <bdi lang="en" dir="ltr">{item.title.slice(0, -1)}<span className="font-[Arial,sans-serif]">2</span></bdi>
                : item.title}
              {item.year != null && <> <bdi lang="en" dir="ltr" className="font-[Arial,sans-serif]">{String(item.year)}</bdi></>}
            </bdi>
          </h3>
          {item.synopsis && <p className="wrap-anywhere text-sm leading-relaxed lg:text-base text-[#e2e1e1]" dir="auto">{item.synopsis}</p>}
          {item.genres.length > 0 && <ul className="flex flex-wrap gap-2 text-sm text-[#D2D2D2]">
            {item.genres.map(genre => <li key={genre} className="rounded-lg border border-[#e2e1e1] px-2 py-1.5">{genre}</li>)}
          </ul>}
          <p className="flex items-center gap-2 text-sm lg:text-base">
            <span className="inline-flex shrink-0 items-center [&>.iconify]:block [&>span]:bg-[#9747ff]!"><HomeIcon name="calendar" /></span>
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <span>اکران : </span>
              <time dateTime={item.originalReleaseDate} dir="ltr" className="font-[Arial,sans-serif]">{releaseDateFormat.format(new Date(item.originalReleaseDate))}</time>
            </span>
          </p>
        </div>)}
      </div>
      <div className="relative order-first aspect-2/1 w-full min-w-0 lg:order-last" dir="ltr">
        {items.map((item, index) => {
          const offset = (index - active + items.length) % items.length;
          const position = offset === 0 ? 'left-1/2 z-10' : offset === 1 ? 'left-[84%] scale-75' : 'left-[16%] scale-75';
          return <button key={item.id} type="button" aria-label={item.title} aria-pressed={offset === 0}
            ref={button => { if (button) buttons.current.set(item.id, button); else buttons.current.delete(item.id); }}
            onClick={() => setSelectedId(item.id)}
            onKeyDown={event => {
              if (items.length < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
              event.preventDefault();
              const next = items[(index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length];
              setSelectedId(next.id);
              buttons.current.get(next.id)?.focus();
            }}
            className={`absolute top-1/2 aspect-3/4 w-[36%] -translate-x-1/2 -translate-y-1/2 cursor-pointer overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-safe:transition-[left,scale] motion-safe:duration-500 motion-safe:ease-in-out ${position}`}>
            <Artwork key={item.imageKey} src={item.imageKey ? '/assets/items/' + item.id : undefined}
              sizes="(min-width: 1280px) 200px, (min-width: 1024px) 18vw, 36vw" />
            <span aria-hidden="true" className={`pointer-events-none absolute inset-0 bg-black/70 motion-safe:transition-opacity motion-safe:duration-500 ${offset === 0 ? 'opacity-0' : 'opacity-100'}`} />
          </button>;
        })}
      </div>
    </div>
  </section>;
}
