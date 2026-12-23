'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Swiper, SwiperSlide } from 'swiper/react';
import { A11y, Autoplay, EffectCreative, Keyboard } from 'swiper/modules';
import type { Swiper as SwiperInstance } from 'swiper';
import 'swiper/css';
import 'swiper/css/effect-creative';
import { CarouselArrow } from './carousel-arrow';
import { HomeIcon } from './home-icon';
import { Artwork } from '../features/homepage/artwork';
import { MovieLink } from '../features/catalog/movie-link';
import './poster-slider.css';

export type PosterSlide = {
  id: string;
  title: string;
  year?: number | null;
  imdbScore?: number | null;
  image?: string;
  artworkOnLeft?: boolean;
  path?: string;
};

const motionQuery = '(prefers-reduced-motion: reduce)';

function subscribeToMotionPreference(notify: () => void) {
  const preference = window.matchMedia(motionQuery);
  preference.addEventListener('change', notify);
  return () => preference.removeEventListener('change', notify);
}

function positionCards(swiper: SwiperInstance) {
  for (const slide of swiper.slides) {
    const rawProgress = slide.progress ?? 0;
    const count = swiper.slides.length;
    // Swiper can leave a second neighbor across the loop seam. Position it
    // on the shorter side so both outer cards remain visible.
    const wrapped = swiper.params.loop
      ? rawProgress - Math.round(rawProgress / count) * count
      : rawProgress;
    const distance = Math.abs(wrapped);
    const progress = Math.min(2, distance);
    const far = Math.max(0, progress - 1);
    slide.style.setProperty('--hero-near', String(Math.min(1, progress)));
    slide.style.setProperty('--hero-far', String(far));
    slide.style.setProperty('--hero-far-mix', String(progress ? far / progress : 0));
    slide.style.zIndex = String(swiper.slides.length - Math.round(distance));
    const offset = slide.swiperSlideOffset ?? 0;
    slide.style.transform = `translateX(calc(${-offset}px - ${wrapped} * var(--hero-shift)))`;
  }
}

export function PosterSlider({ slides, label, showYear = true }: {
  slides: PosterSlide[];
  label: string;
  showYear?: boolean;
}) {
  const [slider, setSlider] = useState<SwiperInstance | null>(null);
  const [active, setActive] = useState(0);
  const [visible, setVisible] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [dragging, setDragging] = useState(false);
  const reducedMotion = useSyncExternalStore(
    subscribeToMotionPreference, () => window.matchMedia(motionQuery).matches, () => true,
  );
  const many = slides.length > 1;
  const loop = slides.length >= 5;
  const canPlay = many && visible && !reducedMotion && !keyboardFocus && !dragging;
  useEffect(() => {
    if (!slider || slider.destroyed) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(slider.el);
    return () => observer.disconnect();
  }, [slider]);

  useEffect(() => {
    if (!slider || slider.destroyed) return;
    if (canPlay) slider.autoplay.start();
    else slider.autoplay.stop();
  }, [slider, canPlay]);

  if (!slides.length) return null;

  return <section aria-label={label} className="hero-slider relative mx-auto max-w-7xl lg:max-w-[min(1280px,max(1px,calc((100svh-236px)*1280/397)))]"
    onFocus={event => setKeyboardFocus(event.target.matches('button:focus-visible'))}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false); }}>
    <div className="relative">
      <Swiper
        className="hero-track"
        modules={[A11y, Autoplay, EffectCreative, Keyboard]}
        effect="creative"
        speed={reducedMotion ? 0 : 600}
        autoplay={{ enabled: false, delay: 5000, disableOnInteraction: false, waitForTransition: false }}
        creativeEffect={{
          limitProgress: 2,
          perspective: false,
        }}
        keyboard={{ enabled: true, onlyInViewport: true }}
        a11y={{ containerMessage: label, slideLabelMessage: 'اسلاید {{index}} از {{slidesLength}}' }}
        loop={loop}
        rewind={many && !loop}
        onSwiper={setSlider}
        onSetTranslate={positionCards}
        onSliderFirstMove={() => setDragging(true)}
        onTouchEnd={() => setDragging(false)}
        onSlideChange={instance => setActive(instance.realIndex)}
      >
        {slides.map(slide => <SwiperSlide key={slide.id}>
          {({ isActive }) => <div className="hero-slide">
            <div className="hero-card">
              <div className={slide.artworkOnLeft ? 'hero-artwork hero-artwork-left' : 'hero-artwork'}>
                <Artwork key={slide.image ?? slide.id} src={slide.image} sizes="(min-width: 1440px) 744px, (min-width: 1024px) 58vw, 100vw" />
              </div>
              <div className="hero-caption" data-active={isActive} aria-hidden={!isActive}>
                <div className="hero-caption-content">
                  <div className="hero-heading">
                    {showYear && slide.year != null && <p className="hero-year" dir="ltr">
                      <span>{slide.year}</span>
                      <HomeIcon name="calendar" />
                    </p>}
                    <h2 className="line-clamp-3 wrap-anywhere"><bdi>{slide.title}</bdi></h2>
                  </div>
                  {slide.imdbScore != null && <p dir="ltr" className="hero-rating">
                    <span className="hero-imdb">IMDb</span>
                    <span>{slide.imdbScore}/10</span>
                  </p>}
                </div>
              </div>
              <MovieLink path={slide.path} label={slide.title} tabIndex={isActive ? undefined : -1}
                className="absolute inset-0 z-10 rounded-xl" />
            </div>
          </div>}
        </SwiperSlide>)}
      </Swiper>
      {many && <>
        <CarouselArrow direction="previous" label="اسلاید قبلی" onClick={() => slider?.slidePrev()}
          className="absolute inset-s-2 top-1/2 z-10 -translate-y-1/2 lg:inset-s-[15.625%]" />
        <CarouselArrow direction="next" label="اسلاید بعدی" onClick={() => slider?.slideNext()}
          className="absolute inset-e-2 top-1/2 z-10 -translate-y-1/2 lg:inset-e-[15.625%]" />
      </>}
    </div>
    {many && <div className="relative mx-auto mt-3 flex max-w-[80%] flex-wrap justify-center sm:mt-8 lg:mt-12">
      {slides.map((slide, index) => <button type="button" key={slide.id} aria-label={slide.title}
        aria-current={index === active ? 'true' : undefined}
        onClick={() => loop ? slider?.slideToLoop(index) : slider?.slideTo(index)}
        className="hero-dot grid size-6 cursor-pointer place-items-center rounded-full">
        <span aria-hidden="true" className="size-2 rounded-full" />
      </button>)}
    </div>}
  </section>;
}
