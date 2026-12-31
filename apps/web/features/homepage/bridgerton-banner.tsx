import Image from 'next/image';
import Link from 'next/link';
import { homepageCollections } from '../../../../shared/homepage-collections';
import bannerArtwork from '../../public/collections/bridgerton/banner.png';
import './bridgerton-banner.css';

export const bridgertonArtwork = '/collections/bridgerton/banner.png';
export const bridgertonDescription = 'داستان این مجموعه زندگی خواهر و برادرهای صمیمی خانوادهٔ اصیل و بانفوذ بریجرتون را دنبال می‌کند.';

export function BridgertonBanner({ image, preview = false }: { image?: string; preview?: boolean } = {}) {
  const cta = 'مشاهده کالکشن بریجرتون';
  return (
    <section className="bridgerton-banner mx-auto max-w-7xl" data-banner-preview={preview || undefined} aria-labelledby="bridgerton-heading" lang="fa" dir="rtl">
      <Image
        className="bridgerton-banner-art"
        src={image ?? bannerArtwork}
        alt=""
        width={2566}
        height={790}
        sizes="(min-width: 1344px) 1280px, (min-width: 640px) calc(100vw - 64px), calc(100vw - 32px)"
        unoptimized
      />
      <div className="bridgerton-banner-copy">
        <h2 id="bridgerton-heading" lang="en" dir="ltr">BRIDGERTON</h2>
        <p>{bridgertonDescription}</p>
        {preview
          ? <span className="bridgerton-banner-cta">{cta}</span>
          : <Link className="bridgerton-banner-cta" href={'/collections/' + homepageCollections.bridgerton}>{cta}</Link>}
      </div>
    </section>
  );
}
