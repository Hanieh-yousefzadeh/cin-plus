import Link from 'next/link';
import { catalogPagination } from '../../../shared/catalog-pagination';
import { Icon } from './icon';

const number = new Intl.NumberFormat('fa-IR', { useGrouping: false });

export function CatalogPagination({ page, pageCount, href, replace = false }: {
  page: number; pageCount: number; href: (page: number) => string; replace?: boolean;
}) {
  const { numberedPages, overflowPage, previousPage, nextPage } = catalogPagination(page, pageCount);
  return <nav className="catalog-pagination" aria-label="صفحه‌بندی فهرست">
    {previousPage !== null ? <Link className="catalog-prev" href={href(previousPage)} replace={replace}
      aria-label="قبلی"><Icon name="chevron" /></Link>
      : <span className="catalog-prev" aria-hidden="true"><Icon name="chevron" /></span>}
    {numberedPages.map(value => <Link key={value} href={href(value)} replace={replace} aria-current={value === page ? 'page' : undefined}
      aria-label={'صفحه ' + number.format(value)}>{number.format(value)}</Link>)}
    {pageCount > 2 && overflowPage !== 3 && <span className="catalog-page-gap" aria-hidden="true">…</span>}
    {overflowPage !== null && <span aria-current="page" aria-label={'صفحه ' + number.format(overflowPage)}>
      {number.format(overflowPage)}
    </span>}
    {nextPage !== null ? <Link className="catalog-next" href={href(nextPage)} replace={replace} rel="next">
      <span className="catalog-next-label">بعدی</span><Icon name="chevron" />
    </Link> : <span className="catalog-next" aria-disabled="true">
      <span className="catalog-next-label">بعدی</span><Icon name="chevron" />
    </span>}
  </nav>;
}
