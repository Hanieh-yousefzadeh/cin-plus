export function catalogPagination(page: number, pageCount: number) {
  const numberedPages = Array.from({ length: Math.min(pageCount, 2) }, (_, index) => index + 1);
  return {
    numberedPages,
    overflowPage: page > 2 ? page : null,
    previousPage: page > 1 ? page - 1 : null,
    nextPage: page < pageCount ? page + 1 : null,
  };
}
