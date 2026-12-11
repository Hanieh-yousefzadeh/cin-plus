'use client';

import { useRef, useState } from 'react';
import { Swiper, SwiperSlide } from 'swiper/react';
import { A11y, EffectCreative, Keyboard } from 'swiper/modules';
import type { Swiper as SwiperInstance } from 'swiper';
import 'swiper/css';
import 'swiper/css/effect-creative';
import { HomeIcon } from './home-icon';
import { Artwork } from '../features/homepage/artwork';

export type PosterSlide = { id: string; title: string; year?: number | null; imdbScore?: number | null; image?: string };

export function PosterSlider({ slides, label, showYear = true }: {
  slides: PosterSlide[];
  label: string;
  showYear?: boolean;
}) {
  const slider = useRef<SwiperInstance | null>(null);
  const [active, setActive] = useState(0);
  const many = slides.length > 1;
  const loop = slides.length >= 5;
  if (!slides.length) return null;

  return <section aria-label={label} className="relative mx-auto max-w-7xl lg:max-w-[min(1280px,max(1px,calc((100svh_-_216px)*1280/397)))]">
    <div className="relative">
      <Swiper
        modules={[A11y, EffectCreative, Keyboard]}
        effect="creative"
        creativeEffect={{
          limitProgress: 2,
          prev: { translate: ['-16.7%', 0, -1], scale: 0.784 },
          next: { translate: ['16.7%', 0, -1], scale: 0.784 },
        }}
        keyboard={{ enabled: true, onlyInViewport: true }}
        a11y={{ containerMessage: label, slideLabelMessage: 'اسلاید {{index}} از {{slidesLength}}' }}
        loop={loop}
        rewind={many && !loop}
        onSwiper={instance => { slider.current = instance; }}
        onSlideChange={instance => setActive(instance.realIndex)}
      >
        {slides.map(slide => <SwiperSlide key={slide.id}>
          {({ isActive }) => <div className="relative mx-auto aspect-[4/3] overflow-hidden rounded-2xl sm:aspect-[744/397] lg:w-[58.125%]">
            <Artwork key={slide.image ?? slide.id} src={slide.image} sizes="(min-width: 1440px) 744px, (min-width: 1024px) 58vw, 100vw" />
            {isActive && <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/75 to-transparent px-5 pb-5 pt-14 sm:px-6">
              {showYear && slide.year != null && <p className="mb-1 text-base text-neutral-200">{slide.year}</p>}
              <h2 className="line-clamp-3 wrap-anywhere text-xl font-bold sm:text-2xl"><bdi>{slide.title}</bdi></h2>
              {slide.imdbScore != null && <p dir="ltr" className="mt-2 flex justify-end gap-2 text-sm">
                <span className="rounded bg-[#f5c518] px-2 font-bold text-black">IMDb</span>
                <span>{slide.imdbScore.toFixed(1)}/10</span>
              </p>}
            </div>}
          </div>}
        </SwiperSlide>)}
      </Swiper>
      {many && <>
        <button type="button" aria-label="اسلاید قبلی" onClick={() => slider.current?.slidePrev()}
          className="absolute inset-s-2 top-1/2 z-10 grid h-12 w-10 -translate-y-1/2 place-items-center rounded-lg bg-[#462a6c] lg:inset-s-[16%]">
          <HomeIcon name="chevronRight" />
        </button>
        <button type="button" aria-label="اسلاید بعدی" onClick={() => slider.current?.slideNext()}
          className="absolute inset-e-2 top-1/2 z-10 grid h-12 w-10 -translate-y-1/2 place-items-center rounded-lg bg-[#462a6c] lg:inset-e-[16%]">
          <HomeIcon name="chevronLeft" />
        </button>
      </>}
    </div>
    {many && <div className="mx-auto mt-5 flex max-w-[80%] flex-wrap justify-center sm:mt-10">
      {slides.map((slide, index) => <button type="button" key={slide.id} aria-label={slide.title}
        aria-current={index === active ? 'true' : undefined}
        onClick={() => loop ? slider.current?.slideToLoop(index) : slider.current?.slideTo(index)}
        className="grid size-6 place-items-center rounded-full">
        <span aria-hidden="true" className={'size-2 rounded-full ' + (index === active ? 'bg-white' : 'bg-neutral-500')} />
      </button>)}
    </div>}
  </section>;
}
