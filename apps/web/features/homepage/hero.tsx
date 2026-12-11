import { PosterSlider } from '../../components/poster-slider';
import type { Card } from './api';

const designPreview = [
  { id: 'spider-man', title: 'Spider-Man: Brand New Day', year: 2026 },
  { id: 'the-swan', title: 'The Swan: Behind the Mirror', year: 2026 },
  { id: 'grand-theft-auto-vi', title: 'Grand Theft Auto VI: An Extended Look 2026', year: 2026 },
  { id: 'outlander', title: 'Outlander: Blood of My Blood', year: 2026 },
  { id: 'pretty-lethal', title: 'Pretty Lethal', year: 2026 },
];

export function Hero({ items }: { items: Card[] }) {
  if (!items.length) {
    return <div className="mx-auto max-w-7xl">
      <p role="status" className="mb-4 text-sm text-neutral-300">هنوز محتوایی برای اسلایدر منتشر نشده است.</p>
      {process.env.NODE_ENV === 'development' && <>
        <p className="mb-4 text-sm text-neutral-300">پیش‌نمایش طرح فیگما (فقط محیط توسعه)</p>
        <PosterSlider label="پیش‌نمایش اسلایدر" slides={designPreview.map(slide => ({
          ...slide,
          image: '/hero/' + slide.id + '.jpg',
        }))} />
      </>}
    </div>;
  }

  return <PosterSlider label="برگزیده‌ها" slides={items.map(item => ({
    id: item.id,
    title: item.title,
    year: item.year,
    image: item.imageKey ? '/assets/items/' + item.id : undefined,
  }))} />;
}
