import Link from 'next/link';
import { catalogPagination } from '../../../../shared/catalog-pagination';

const pageTile = 'grid h-12 shrink-0 place-items-center rounded-[10px] border border-white/10 bg-linear-to-b from-[#181622] to-[#262332] text-base shadow-[inset_0_0_5px_#ffffff1f]';
const pageLink = 'cursor-pointer hover:border-[#6738a3] hover:from-[#17161b] hover:to-[#201e26] hover:text-[#a879ee] focus-visible:border-[#6738a3] focus-visible:from-[#17161b] focus-visible:to-[#201e26] focus-visible:text-[#a879ee] motion-safe:transition-colors';
const nextTile = 'w-18';
const currentPageTile = 'aria-[current=page]:border-[#6738a3] aria-[current=page]:text-[#a879ee]';

export function CatalogPagination({ page, pages, href, label , className = ''}: {
  page: number;
  pages: number;
  href: (page: number) => string;
  label: string;
  className?: string;
}) {
  const { numberedPages, overflowPage, nextPage } = catalogPagination(page, pages);
  return <nav dir="rtl" aria-label={label}  className={`mt-9 flex items-center justify-center-safe gap-2.5 overflow-x-auto p-1 lg:mt-11 ${className}`}>
      {numberedPages.map(item => <Link key={item} href={href(item)} aria-current={item === page ? 'page' : undefined}
          className={`${pageTile} ${pageLink} ${currentPageTile} western-digits w-12`}>{item}</Link>)}
      <span aria-current={overflowPage !== null ? 'page' : undefined} aria-hidden={overflowPage === null ? true : undefined} className={`${pageTile} ${currentPageTile} w-12.5`}>
        {overflowPage !== null && <span className="sr-only">صفحه {overflowPage}</span>}
        <span aria-hidden="true">…</span>
      </span>
      {nextPage !== null
        ? <Link href={href(nextPage)} className={`${pageTile} ${pageLink} ${nextTile}`}>بعدی</Link>
        : <span aria-disabled="true" className={`${pageTile} ${nextTile} opacity-50`}>بعدی</span>}
    </nav>;
}
