import Link from 'next/link';

const pageTile = 'grid h-12 shrink-0 place-items-center rounded-[10px] border border-white/10 bg-linear-to-b from-[#181622] to-[#262332] text-base shadow-[inset_0_0_5px_#ffffff1f]';
const pageLink = 'cursor-pointer hover:border-[#6738a3] hover:from-[#17161b] hover:to-[#201e26] hover:text-[#a879ee] focus-visible:border-[#6738a3] focus-visible:from-[#17161b] focus-visible:to-[#201e26] focus-visible:text-[#a879ee] motion-safe:transition-colors';
const nextTile = 'w-18';
const currentPageTile = 'aria-[current=page]:border-[#6738a3] aria-[current=page]:text-[#a879ee]';

function paginationItems(pages: number) {
  return Array.from({ length: Math.min(pages, 2) }, (_, index) => index + 1);
}

export function CatalogPagination({ page, pages, href, label , className = ''}: {
  page: number;
  pages: number;
  href: (page: number) => string;
  label: string;
  className?: string;
}) {
  return <nav dir="rtl" aria-label={label}  className={`mt-9 flex items-center justify-center-safe gap-2.5 overflow-x-auto p-1 lg:mt-11 ${className}`}>
      {paginationItems(pages).map(item => <Link key={item} href={href(item)} aria-current={item === page ? 'page' : undefined}
          className={`${pageTile} ${pageLink} ${currentPageTile} western-digits w-12`}>{item}</Link>)}
      <span aria-current={page > 2 ? 'page' : undefined} aria-hidden={page <= 2 ? true : undefined} className={`${pageTile} ${currentPageTile} w-12.5`}>
        {page > 2 && <span className="sr-only">صفحه {page}</span>}
        <span aria-hidden="true">…</span>
      </span>
      {page < pages
        ? <Link href={href(page + 1)} className={`${pageTile} ${pageLink} ${nextTile}`}>بعدی</Link>
        : <span aria-disabled="true" className={`${pageTile} ${nextTile} opacity-50`}>بعدی</span>}
    </nav>;
}
