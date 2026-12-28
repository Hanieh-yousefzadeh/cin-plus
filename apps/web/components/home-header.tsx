'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';

import { HomeIcon } from './home-icon';
import { HomeCatalogSearch } from './home-catalog-search';
import { CatalogMegaMenu } from './catalog-mega-menu';

export function HomeHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [profileState, setProfileState] = useState<'idle' | 'loading' | 'error'>('idle');
  const probing = useRef(false);
  const spacer = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);

  async function openProfile() {
    if (probing.current) return;
    probing.current = true;
    setProfileState('loading');
    try {
      const response = await fetch('/api/viewer/movie-details/me/favorites?limit=1',
        { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!response.ok && response.status !== 401) throw new Error('Session probe failed');
      router.push(response.status === 401 ? '/login' : '/profile');
      setProfileState('idle');
    } catch { setProfileState('error'); }
    finally { probing.current = false; }
  }

  useLayoutEffect(() => {
    const container = spacer.current;
    const element = header.current;
    if (!container || !element) return;

    const syncHeight = () => {
      container.style.blockSize = `${element.getBoundingClientRect().height}px`;
    };
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <>
    <div ref={spacer} className="h-49 max-sm:h-30 lg:h-24" />
    <header ref={header} className="site-header fixed inset-x-0 top-0 z-40 [--header-control-bg:#191A25]">
      <div className="mx-auto grid max-w-360 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 pb-4 pt-4 max-sm:grid-cols-[72px_minmax(0,1fr)_44px] max-sm:gap-x-2 max-sm:gap-y-2 max-sm:py-3 sm:px-8 lg:grid-cols-[120px_1fr_minmax(0,320px)_52px] lg:gap-x-6 lg:px-8.5 lg:pt-8">
        <Link href="/" aria-label="CIN+، صفحهٔ اصلی" className="col-start-1 row-start-1 w-fit cursor-pointer rounded-sm max-sm:flex max-sm:min-h-11 max-sm:items-center">
          <Image src="/cin-plus.svg" alt="" width={120} height={48} className="max-sm:h-auto max-sm:w-18" loading="eager" unoptimized />
        </Link>

        <nav aria-label="ناوبری اصلی" className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[18px] font-normal leading-none max-sm:col-span-3 max-sm:gap-x-2 max-sm:*:flex max-sm:*:flex-1 max-sm:*:justify-center max-sm:[&>div>button:not([aria-label])]:w-full max-sm:[&>div>button:not([aria-label])]:justify-center sm:gap-x-8 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:ms-6 lg:gap-x-12">
          <Link href="/" aria-current={pathname === '/' ? 'page' : undefined} className="inline-flex min-h-11 items-center gap-2 cursor-pointer rounded-sm text-[#939393] hover:text-white aria-[current=page]:text-white [&_svg_path]:fill-[#939393] hover:[&_svg_path]:fill-[#5915ba] aria-[current=page]:[&_svg_path]:fill-[#5915ba] motion-safe:transition-colors motion-safe:[&_svg_path]:transition-colors lg:w-16.25">
            <HomeIcon name="home" />خانه
          </Link>
          <CatalogMegaMenu pathname={pathname} />
        </nav>

        <HomeCatalogSearch key={pathname} />

        <button type="button" onClick={() => void openProfile()} disabled={profileState === 'loading'}
          aria-label={profileState === 'error' ? 'تلاش دوباره برای باز کردن پروفایل' : 'پروفایل کاربری'}
          aria-busy={profileState === 'loading'} className="group relative col-start-2 row-start-1 grid size-12 place-items-center justify-self-end rounded-full bg-(--header-control-bg) shadow-[inset_0_0_4px_1px_#e4e4e499] max-sm:col-start-3 max-sm:size-11 lg:col-start-4 cursor-pointer disabled:cursor-wait lg:justify-self-center">
          <span className="pointer-events-none grid size-full place-items-center rounded-full border border-transparent border-b-[#7754AC] group-hover:border-[#7754AC] motion-safe:transition-colors"><HomeIcon name="profile" /></span>
          <span aria-hidden="true" className="pointer-events-none absolute inset-s-1/2 top-full mt-3 translate-x-1/2 whitespace-nowrap rounded-md bg-[#121116]/90 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 motion-safe:transition-opacity motion-safe:duration-150">
            {profileState === 'error' ? 'تلاش دوباره' : 'پروفایل کاربری'}
          </span>
        </button>
        {profileState === 'error' && <p role="status" className="absolute inset-e-4 top-full rounded-lg bg-[#211b30] px-3 py-2 text-xs">
          بررسی حساب انجام نشد. برای تلاش دوباره، دکمهٔ پروفایل را بزنید.
        </p>}
      </div>
    </header>
    </>
  );
}
