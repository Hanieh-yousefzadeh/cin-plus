'use client';

import { Children, useId, useState, type ReactNode } from 'react';
import { CarouselArrow } from '../../components/carousel-arrow';

const visibleCount = 6;

export function MovieShelf({ children, label, related = false }: { children: ReactNode; label: string; related?: boolean }) {
  const cards = Children.toArray(children);
  const [start, setStart] = useState(0);
  const track = useId();
  const last = Math.max(0, cards.length - visibleCount);
  const first = Math.min(start, last);
  const arrow = related
    ? 'absolute top-[calc((100cqw-5rem)/6*125/193)] z-10 -translate-y-1/2 disabled:opacity-50'
    : 'absolute top-[40%] z-10 -translate-y-1/2 disabled:opacity-40';

  return <div dir="rtl">
    <ul aria-label={label} className="grid auto-cols-[42%] grid-flow-col gap-4 overflow-x-auto pb-3 sm:auto-cols-[26%] lg:hidden">
      {cards}
    </ul>
    <div className={related ? 'relative hidden @container lg:block' : 'relative hidden lg:block'}>
      <ul id={track} aria-label={label} className="grid grid-cols-6 gap-4">
        {cards.slice(first, first + visibleCount)}
      </ul>
      {last > 0 && <>
        <CarouselArrow direction="previous" label={label + '، قبلی'} aria-controls={track} disabled={first === 0}
          onClick={() => setStart(Math.max(0, first - 1))}
          className={arrow + (related ? ' -inset-s-3' : ' inset-s-0')} />
        <CarouselArrow direction="next" label={label + '، بعدی'} aria-controls={track} disabled={first === last}
          onClick={() => setStart(Math.min(last, first + 1))}
          className={arrow + (related ? ' -inset-e-3' : ' inset-e-0')} />
        <p role="status" className="sr-only">{first + 1} تا {Math.min(first + visibleCount, cards.length)} از {cards.length}</p>
      </>}
    </div>
  </div>;
}
