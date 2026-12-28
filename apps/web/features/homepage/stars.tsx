'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { CarouselArrow } from '../../components/carousel-arrow';
import type { Person } from './api';
import { Artwork } from './artwork';

type StarsProps = {
  people: readonly Person[];
  headingClassName?: string;
  useDefaultAvatar?: boolean;
};

export function Stars({ people,
  headingClassName = 'text-lg lg:text-xl',
  useDefaultAvatar,
}: StarsProps) {
  const headingId = useId();
  const trackId = useId();
  const track = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  useEffect(() => {
    const list = track.current;
    if (!list) return;

    function update() {
      if (!list) return;
      const max = list.scrollWidth - list.clientWidth;
      const offset = -list.scrollLeft;
      setEdges({ start: offset <= 1, end: offset >= max - 1 });
    }

    const observer = new ResizeObserver(update);
    observer.observe(list);
    list.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', update);
    };
  }, [people.length]);

  function move(direction: -1 | 1) {
    const list = track.current;
    const first = list?.firstElementChild;
    if (!list || !first) return;
    const step = first.getBoundingClientRect().width + Number.parseFloat(getComputedStyle(list).columnGap);
    list.scrollBy({
      left: direction * step,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  if (!people.length) return null;

  const arrowPosition = 'absolute top-[calc(var(--portrait)/2)] -translate-y-1/2 disabled:opacity-50';

  return (
    <section aria-labelledby={headingId} lang="fa" dir="rtl" className="@container">
      <h2 id={headingId} className={`mb-8 ${headingClassName} font-normal lg:mb-11`}>ستارگان</h2>
      <div className="relative [--visible:3] [--gap:0.75rem] [--portrait:calc((100cqw-(var(--visible)-1)*var(--gap))/var(--visible))] sm:[--visible:5] sm:[--gap:1rem] lg:[--visible:7] xl:[--visible:9] xl:[--gap:1.5rem]">
        <ul
          id={trackId}
          ref={track}
          aria-labelledby={headingId}
          tabIndex={0}
          className="grid snap-x snap-mandatory auto-cols-(--portrait) grid-flow-col gap-x-(--gap) overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden"
        >
          {people.map(person => (
            <li key={person.id} className="min-w-0 snap-start text-center">
              <Link href={`/stars/${person.id}`} prefetch={false}
                className="block rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#a879ee]">
                <div
                  className="relative aspect-square overflow-hidden rounded-full [&_img]:object-top data-[framing=ronan]:[&_img]:origin-[25%_0%] data-[framing=ronan]:[&_img]:scale-125"
                  data-framing={person.firstName === 'Saoirse' && person.lastName === 'Ronan' ? 'ronan' : undefined}
                >
                  <Artwork
                    src={person.imageKey ? '/assets/people/' + person.id : undefined}
                    useDefaultAvatar={useDefaultAvatar}
                    sizes="(min-width: 1280px) 120px, (min-width: 1024px) 14vw, (min-width: 640px) 20vw, 33vw"
                  />
                </div>
                <p className="mt-4 text-sm leading-relaxed text-white wrap-anywhere">
                  <bdi>{person.homepageDisplayName ?? `${person.firstName} ${person.lastName}`.trim()}</bdi>
                </p>
              </Link>
            </li>
          ))}
        </ul>
        {!(edges.start && edges.end) && (
          <>
            <CarouselArrow direction="previous" label="ستارهٔ بعدی" aria-controls={trackId}
              className={`${arrowPosition} left-0 sm:-left-3 rtl:[&_svg]:transform-none`}
              disabled={edges.end} onClick={() => move(-1)} />
            <CarouselArrow direction="next" label="ستارهٔ قبلی" aria-controls={trackId}
              className={`${arrowPosition} right-0 sm:-right-3 rtl:[&_svg]:transform-none`}
              disabled={edges.start} onClick={() => move(1)} />
          </>
        )}
      </div>
    </section>
  );
}
