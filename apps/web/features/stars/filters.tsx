'use client';

import { useRouter } from 'next/navigation';
import { HomeIcon } from '../../components/home-icon';

const fieldClass = 'movies-filter min-h-10 w-full rounded-lg border border-[#34303a] border-s-[#7359ca] bg-[linear-gradient(to_left,#271c4a,#272728_60%)] px-3 text-start text-sm text-white';

export function StarsFilters({ q, role }: { q: string; role: string }) {
  const router = useRouter();

  function navigate(name: string, nextRole: string) {
    const params = new URLSearchParams();
    if (name.trim()) params.set('q', name.trim());
    if (nextRole) params.set('role', nextRole);
    router.push(params.size ? `/stars?${params}` : '/stars');
  }

  return <form action="/stars" role="search" method="get"
    className="grid grid-cols-2 gap-3 rounded-2xl border border-[#2a2a2d] bg-[linear-gradient(#1a1a1a,#131316_65%,#1b162f)] p-3 shadow-[inset_0_1px_5px_#ffffff18] sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.4fr)_auto] lg:gap-5 lg:px-8 lg:py-4"
    onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      navigate(String(data.get('q') ?? ''), String(data.get('role') ?? ''));
    }}>
    <input type="search" name="q" defaultValue={q} maxLength={160} aria-label="نام بازیگر یا کارگردان" placeholder="نام بازیگر یا کارگردان"
      className={`${fieldClass} col-span-2 min-w-0 sm:col-span-1`} />
    <div className="relative min-w-0">
      <select name="role" aria-label="نقش" value={role} className={`${fieldClass} movies-filter-refined peer cursor-pointer appearance-none pe-9`}
        onChange={event => navigate(q, event.currentTarget.value)}>
        <option value="">همه</option>
        <option value="actor">بازیگران</option>
        <option value="director">کارگردانان</option>
      </select>
      <svg aria-hidden="true" viewBox="0 0 12 12" fill="none"
        className="pointer-events-none absolute inset-e-3 top-1/2 size-3 -translate-y-1/2 text-white/85 peer-open:rotate-180 motion-safe:transition-transform motion-safe:duration-350 motion-safe:ease-in-out">
        <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
    <button type="submit" className="flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[linear-gradient(to_left,#5b3684,#5915ba)] px-5 text-base shadow-[inset_0_1px_5px_#ffffff30] [&>svg]:size-4.5 [&>svg]:brightness-110">
      <HomeIcon name="search" />جستجو
    </button>
  </form>;
}
