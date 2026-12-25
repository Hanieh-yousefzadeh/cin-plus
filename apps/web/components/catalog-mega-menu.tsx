'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { HomeIcon } from './home-icon';

import { catalogGenres } from '../features/catalog/catalog-genres';
const menus = [
  { kind: 'movie', label: 'فیلم', width: 'lg:w-16.75', featured: ['۲۵۰ فیلم برتر', 'پرطرفدارترین فیلم‌ها'] },
  { kind: 'series', label: 'سریال', width: '', featured: ['۲۵۰ سریال برتر', 'پرطرفدارترین سریال‌ها'] },
] as const;
type Kind = (typeof menus)[number]['kind'];
const tileHover = 'cursor-pointer hover:bg-[#26262c] hover:border-[#9747ff]/55 hover:shadow-[0_0_8px_#9747ff20] motion-safe:transition-[background-color,border-color,box-shadow] motion-safe:duration-150';

export function CatalogMegaMenu({ pathname }: { pathname: string }) {
  const useWesternDigits = pathname === '/movies';
  const id = useId();
  const [open, setOpen] = useState<Kind | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggers = useRef<Partial<Record<Kind, HTMLButtonElement>>>({});
  const openedByHover = useRef(false);

  function cancelClose() {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }

  useEffect(() => cancelClose, []);
  useEffect(() => {
    if (!open) return;
    const trigger = triggers.current[open];
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !trigger?.parentElement?.contains(event.target)) {
        cancelClose();
        setOpen(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      cancelClose();
      setOpen(null);
      if (trigger?.parentElement?.contains(document.activeElement)) trigger.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return menus.map(({ kind, label, featured }) => {
    const expanded = open === kind;
    const route = kind === 'movie' ? '/movies' : '/series';
    const current = pathname === route;
    const active = expanded || current;
    const triggerId = `${id}-${kind}`;
    const navColor = active ? 'text-white [&_svg_path]:stroke-[#5915ba]' : 'text-[#939393] [&_svg_path]:stroke-current';
    return <div key={kind} className={`flex items-center ${kind === 'series' ? 'sm:relative' : 'lg:relative'}`}
      onPointerEnter={event => {
        if (event.pointerType !== 'mouse') return;
        cancelClose();
        if (open !== kind) openedByHover.current = true;
        setOpen(kind);
      }}
      onPointerLeave={event => {
        if (event.pointerType !== 'mouse') return;
        cancelClose();
        closeTimer.current = setTimeout(() => {
          setOpen(current => current === kind ? null : current);
        }, 150);
      }}
      onBlur={event => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        cancelClose();
        setOpen(current => current === kind ? null : current);
      }}>
      <Link href={route} aria-current={current ? 'page' : undefined}
        onClick={() => { cancelClose(); setOpen(null); }}
        className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm motion-safe:transition-colors motion-safe:[&_svg_path]:transition-colors ${kind === 'movie' ? '[&_svg]:h-5.25 [&_svg]:w-5.5' : 'relative -inset-s-2 sm:-inset-s-6'} ${navColor}`}>
        <HomeIcon name={kind} /><span>{label}</span>
      </Link>
      <button type="button" id={triggerId} aria-expanded={expanded} aria-controls={`${triggerId}-panel`}
        aria-label={kind === 'movie' ? 'منوی فیلم‌ها' : 'منوی سریال‌ها'}
        ref={button => { if (button) triggers.current[kind] = button; }}
        className={`inline-flex min-h-11 w-6 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-sm motion-safe:transition-colors motion-safe:[&_svg_path]:transition-colors ${kind === 'series' ? 'relative -inset-s-2 sm:-inset-s-6' : ''} ${navColor}`}
        onClick={event => {
          cancelClose();
          const keepHoverOpen = event.detail > 0 && openedByHover.current && expanded;
          openedByHover.current = false;
          setOpen(expanded && !keepHoverOpen ? null : kind);
        }} />
      <div id={`${triggerId}-panel`} aria-labelledby={triggerId} aria-hidden={!expanded} inert={!expanded}
        className={`absolute inset-x-4 top-full z-10 pt-2 ${kind === 'series' ? 'sm:w-96 sm:inset-x-[calc(12px-1.5rem-7px)_auto]' : 'sm:inset-x-8 lg:inset-x-auto lg:inset-s-0 lg:w-96'} motion-safe:transition-opacity motion-safe:duration-150 ${expanded ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div className="max-h-[50svh] overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-[linear-gradient(145deg,#1d1d23,#121116_65%)] p-3 text-sm leading-snug text-white shadow-[0_12px_32px_#09060dcc]">
          <ul className="grid grid-cols-2 gap-2 lg:grid-cols-3">
            {catalogGenres.map(([slug, genre]) => <li key={genre}><Link className={`grid h-full min-h-11 place-items-center rounded-lg border border-white/10 bg-[#1d1d23] px-2 py-2 text-center ${tileHover}`} onClick={() => setOpen(null)} href={route + '/genre/' + slug}>{genre}</Link></li>)}
          </ul>
          <ul className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
            {featured.map((category, index) => <li key={category}><Link className={`grid h-full min-h-11 place-items-center rounded-lg border border-[#9747ff]/30 bg-[#1d1d23] px-2 py-2 text-center ${tileHover}${useWesternDigits ? ' western-digits' : ''}`} onClick={() => setOpen(null)} href={route + (index === 0 ? '/top-250' : '/most-popular')}>{useWesternDigits ? category.replace('۲۵۰', '250') : category}</Link></li>)}
          </ul>
        </div>
      </div>
    </div>;
  });
}
