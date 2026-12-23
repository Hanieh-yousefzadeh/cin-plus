'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CarouselArrow } from '../../components/carousel-arrow';
import { HomeIcon } from '../../components/home-icon';
import { Artwork } from './artwork';
import { MovieLink, movieDetailsHref } from '../catalog/movie-link';
import type { Card, RecentShelfItem } from './api';
import './recent-movies.css';

const shelfCopy = {
  movie: {
    id: 'recent-movies',
    icon: 'movie',
    error: 'دریافت فیلم‌های به‌روز شده ممکن نشد.',
    empty: 'هنوز فیلمی با تاریخ انتشار مشخص منتشر نشده است.',
    previous: 'فیلم قبلی',
    next: 'فیلم بعدی',
  },
  series: {
    id: 'recent-series',
    icon: 'series',
    error: 'دریافت سریال‌های به‌روز شده ممکن نشد.',
    empty: 'هنوز سریالی با تاریخ انتشار مشخص منتشر نشده است.',
    previous: 'سریال قبلی',
    next: 'سریال بعدی',
  },
  recommendations: {
    id: 'recommendations',
    icon: 'sparkles',
    error: null,
    empty: null,
    previous: 'پیشنهاد قبلی',
    next: 'پیشنهاد بعدی',
  },
} as const;

export function RecentShelfCard({ id, title, titleContent, year, imageKey, imdbScore, genres, path }: Omit<Card, 'year'> & {
  year: Card['year'] | string;
  genres: string[];
  titleContent?: ReactNode;
}) {
  return <li className="group min-w-0 cursor-pointer"
    tabIndex={!movieDetailsHref(path) && (genres.length || imdbScore != null) ? 0 : undefined}>
    <MovieLink path={path}>
      <div className="recent-movies-poster relative overflow-hidden rounded-2xl">
        <Artwork src={imageKey ? '/assets/items/' + id : undefined} sizes="(min-width: 1280px) 194px, 45vw" />
        {(genres.length > 0 || imdbScore != null) && <div
          className="absolute inset-0 grid content-center gap-5 overflow-auto bg-black/75 p-3 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          {genres.length > 0 && <ul className="flex flex-wrap justify-center gap-2 text-center text-xs sm:text-sm">
            {genres.map(genre => <li key={genre} className="wrap-anywhere rounded border border-white/80 px-2 py-1.5">{genre}</li>)}
          </ul>}
          {imdbScore != null && <p dir="ltr" className="flex items-center justify-center gap-2 text-base" aria-label={`IMDb ${imdbScore}/10`}>
            <span aria-hidden="true" className="text-[#ffb000]">★</span>
            <span className="recent-movies-number">{imdbScore} <small className="text-neutral-400">/10</small></span>
          </p>}
        </div>}
      </div>
      <p dir="auto" className="mt-4 flex justify-center gap-x-1 text-center text-sm leading-loose font-medium">
        <bdi className="line-clamp-1 min-w-0 wrap-anywhere" title={title}>{titleContent ?? title}</bdi>
        {year != null && <bdi dir="ltr" className="recent-movies-number shrink-0 text-neutral-400">{year}</bdi>}
      </p>
    </MovieLink>
  </li>;
}

export function RecentShelf({ items, title, kind }: {
  items: (Card | RecentShelfItem)[] | null;
  title: string;
  kind: keyof typeof shelfCopy;
}) {
  const copy = shelfCopy[kind];
  const titleId = copy.id + '-title';
  const trackId = copy.id + '-track';
  const track = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });

  useEffect(() => {
    const list = track.current;
    if (!list) return;
    function update() {
      if (!list) return;
      const distance = Math.abs(list.scrollLeft);
      setEdges({ previous: distance > 1, next: distance < list.scrollWidth - list.clientWidth - 1 });
    }
    const observer = new ResizeObserver(update);
    observer.observe(list);
    list.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', update);
    };
  }, [items]);

  function move(direction: 'previous' | 'next') {
    const list = track.current;
    const card = list?.firstElementChild;
    if (!list || !card) return;
    const step = card.getBoundingClientRect().width + Number.parseFloat(getComputedStyle(list).columnGap);
    list.scrollBy({ left: direction === 'next' ? -step : step,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  if (kind === 'recommendations' && !items?.length) return null;

  return <section className="recent-movies" aria-labelledby={titleId}>
    <h2 id={titleId} className="recent-movies-title flex items-center gap-2 text-lg lg:text-xl">
      <span className="[&_path]:stroke-white" aria-hidden="true"><HomeIcon name={copy.icon} /></span>
      {title}
    </h2>
    {items === null ? <p role="alert">{copy.error}</p>
      : items.length === 0 ? <p role="status">{copy.empty}</p>
        : <div className="recent-movies-shelf">
          <ul ref={track} id={trackId} className="recent-movies-track">
            {items.map(item => <RecentShelfCard key={item.id} id={item.id} title={item.title} imageKey={item.imageKey}
              imdbScore={item.imdbScore} genres={'genres' in item ? item.genres : []}
              year={'originalReleaseDate' in item ? item.originalReleaseDate.slice(0, 4) : item.year}
              path={kind === 'series' ? undefined : item.path} />)}
          </ul>
          <CarouselArrow direction="previous" label={copy.previous} aria-controls={trackId}
            disabled={!edges.previous} onClick={() => move('previous')} className="recent-movies-previous disabled:opacity-50" />
          <CarouselArrow direction="next" label={copy.next} aria-controls={trackId}
            disabled={!edges.next} onClick={() => move('next')} className="recent-movies-next disabled:opacity-50" />
        </div>}
  </section>;
}
