'use client';

import { useState } from 'react';
import type { Card } from './api';
import { HomeIcon } from '../../components/home-icon';
import { Artwork } from './artwork';

export function Hero({ items }: { items: Card[] }) {
  const [index, setIndex] = useState(0);
  const active = index % items.length;
  const current = items[active];
  function step(delta: number) {
    setIndex(position => (position + delta + items.length) % items.length);
  }
  return <section aria-label="برگزیده‌ها" className="relative mx-auto max-w-7xl">
    <div className="relative isolate">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden items-center justify-center lg:flex">
        {[-2, 2, -1, 1].filter(offset => items.length > Math.abs(offset)).map(offset => {
          const far = Math.abs(offset) === 2;
          const neighbor = items[(active + offset + items.length) % items.length];
          const position = offset < 0
            ? (far ? 'start-0' : 'start-[9%]')
            : (far ? 'end-0' : 'end-[9%]');
          return <div key={offset} className={'absolute aspect-[1.87] overflow-hidden rounded-2xl ' + position + (far ? ' w-1/3 opacity-50' : ' w-[45.5%] opacity-80')}>
            <Artwork key={neighbor.id} src={neighbor.imageKey ? '/assets/items/' + neighbor.id : undefined} sizes={far ? '33vw' : '46vw'} />
          </div>;
        })}
      </div>
      <div className="relative mx-auto aspect-4/3 w-full overflow-hidden rounded-2xl shadow-[0_0_50px_#00000057] sm:aspect-[1.874] lg:w-[58.125%]">
        <Artwork key={current.id} src={current.imageKey ? '/assets/items/' + current.id : undefined}
          sizes="(min-width: 1440px) 744px, (min-width: 1024px) 58vw, 100vw" />
        <div aria-live="polite" className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/75 to-transparent px-5 pb-5 pt-16 sm:px-8">
          {current.year && <p className="mb-1 text-sm text-neutral-200">{current.year}</p>}
          <h1 className="line-clamp-3 wrap-anywhere text-xl font-bold sm:text-2xl"><bdi>{current.title}</bdi></h1>
        </div>
      </div>
      {items.length > 1 && <>
        <button type="button" aria-label="اسلاید قبلی" onClick={() => step(-1)}
          className="absolute inset-s-2 top-1/2 grid h-12 w-10 -translate-y-1/2 place-items-center rounded-lg bg-[#462a6c] text-2xl lg:inset-s-[16%]"><HomeIcon name="chevronRight" /></button>
        <button type="button" aria-label="اسلاید بعدی" onClick={() => step(1)}
          className="absolute inset-e-2 top-1/2 grid h-12 w-10 -translate-y-1/2 place-items-center rounded-lg bg-[#462a6c] text-2xl lg:inset-e-[16%]"><HomeIcon name="chevronLeft" /></button>
      </>}
    </div>
    {items.length > 1 && <div className="mx-auto mt-5 flex max-w-[80%] flex-wrap justify-center gap-y-1 sm:mt-10">
      {items.map((item, position) => <button key={item.id} type="button" onClick={() => setIndex(position)}
        aria-label={'اسلاید ' + (position + 1)} aria-current={position === active ? 'true' : undefined}
        className="grid size-6 place-items-center rounded-full">
        <span aria-hidden="true" className={'size-2 rounded-full ' + (position === active ? 'bg-white' : 'bg-neutral-500')} />
      </button>)}
    </div>}
  </section>;
}
