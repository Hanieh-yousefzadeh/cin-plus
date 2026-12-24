import Link from 'next/link';
import type { ReactNode } from 'react';

const prefix = '/catalog/movies/';
const slugPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u;

export function titleDetailsHref(path?: string) {
  const seriesPrefix = '/catalog/series/';
  if (path?.startsWith(seriesPrefix)) return detailsHref(path, seriesPrefix, '/series/');
  return movieDetailsHref(path);
}

export function movieDetailsHref(path?: string) {
  return detailsHref(path, prefix, '/movies/');
}

function detailsHref(path: string | undefined, apiPrefix: string, pagePrefix: string) {
  if (!path?.startsWith(apiPrefix)) return undefined;
  try {
    const slug = decodeURIComponent(path.slice(apiPrefix.length));
    if (slug.length <= 100 && slugPattern.test(slug)) return pagePrefix + encodeURIComponent(slug);
  } catch {
    // Ignore malformed catalog URLs.
  }
}

export function MovieLink({ path, children, className = 'block', label, tabIndex }: {
  path?: string;
  children?: ReactNode;
  className?: string;
  label?: string;
  tabIndex?: number;
}) {
  const href = titleDetailsHref(path);
  return href ? <Link href={href} prefetch={false} aria-label={label} tabIndex={tabIndex}
    className={className + ' cursor-pointer focus-visible:outline-[#a879ee]'}>{children}</Link> : children;
}
