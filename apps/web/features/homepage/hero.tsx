import { PosterSlider } from '../../components/poster-slider';
import type { Card } from './api';

const swanPath = '/catalog/movies/the-swan-behind-the-mirror';

export function Hero({ items }: { items: Card[] }) {
  if (!items.length) {
    return <div className="mx-auto max-w-7xl">
      <p role="status" className="mb-4 text-sm text-neutral-300">هنوز محتوایی برای اسلایدر منتشر نشده است.</p>
    </div>;
  }

  return <PosterSlider label="برگزیده‌ها" slides={items.map(item => ({
    id: item.id,
    title: item.title,
    year: item.year,
    imdbScore: item.imdbScore,
    path: item.path,
    artworkOnLeft: item.path === swanPath,
    image: item.imageKey ? '/assets/items/' + item.id : undefined,
  }))} />;
}
