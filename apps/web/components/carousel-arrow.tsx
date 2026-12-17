import type { ComponentPropsWithoutRef } from 'react';
import { HomeIcon } from './home-icon';
import './carousel-arrow.css';

type CarouselArrowProps = Omit<ComponentPropsWithoutRef<'button'>, 'children' | 'type'> & {
  direction: 'previous' | 'next';
  label: string;
};

export function CarouselArrow({ direction, label, className = '', ...props }: CarouselArrowProps) {
  return <button {...props} type="button" aria-label={label}
    className={`carousel-arrow enabled:cursor-pointer ${className}`} data-direction={direction}>
    <HomeIcon name={direction === 'previous' ? 'chevronLeft' : 'chevronRight'} />
  </button>;
}
