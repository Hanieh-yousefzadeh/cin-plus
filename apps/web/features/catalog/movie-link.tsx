import Link from 'next/link';
import type { ReactNode } from 'react';

const prefix = '/catalog/movies/';
const slugPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u;

export function movieDetailsHref(path?: string) {
  if (!path?.startsWith(prefix)) return undefined;
  try {
    const slug = decodeURIComponent(path.slice(prefix.length));
    if (slug.length <= 100 && slugPattern.test(slug)) return '/movies/' + encodeURIComponent(slug);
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
  const href = movieDetailsHref(path);
  return href ? <Link href={href} prefetch={false} aria-label={label} tabIndex={tabIndex}
    className={className + ' cursor-pointer focus-visible:outline-[#a879ee]'}>{children}</Link> : children;
}
